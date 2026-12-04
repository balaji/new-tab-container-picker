import {
  EXTERNAL_LINK_OPTIONAL_ORIGINS,
  EXTERNAL_LINK_OPTIONAL_PERMISSIONS,
  EXTERNAL_LINK_PERMISSION_QUERY,
  EXTERNAL_LINK_REVOCABLE_PERMISSIONS,
  hasPermissions,
  NEWTAB_OPTIONAL_PERMISSIONS,
  removePermissions,
  requestPermissions,
} from "../lib/permissions.js";
import {
  applySettingsChanges,
  DEFAULT_SETTINGS,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
  STORAGE_KEY_FOCUS_EXISTING_TAB,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
  STORAGE_KEY_OPEN_ON_NEW_TAB,
  saveSettings,
  VALID_CONTAINER_GROUP_ORDERS,
} from "../lib/settings.js";

/**
 * Manage options-page checkboxes, group-order select, optional permission prompts,
 * and live storage synchronization.
 * @param {{
 *   browserApi?: object,
 *   elements: {
 *     openOnNewTabInput?: HTMLInputElement | null,
 *     openOnExternalLinkInput?: HTMLInputElement | null,
 *     focusExistingTabInput?: HTMLInputElement | null,
 *     focusExistingTabRow?: HTMLElement | null,
 *     autoOpenInput?: HTMLInputElement | null,
 *     groupByContainerInput?: HTMLInputElement | null,
 *     containerGroupOrderSelect?: HTMLSelectElement | null,
 *     containerGroupOrderRow?: HTMLElement | null,
 *   },
 *   showStatus: (text: string, isError?: boolean) => void,
 *   listeners: ReturnType<import("../lib/async.js").createListenerRegistry>,
 *   isDestroyed: () => boolean,
 * }} deps
 */
export function createSettingsForm({
  browserApi,
  elements,
  showStatus,
  listeners,
  isDestroyed,
}) {
  const {
    openOnNewTabInput,
    openOnExternalLinkInput,
    focusExistingTabInput,
    focusExistingTabRow,
    autoOpenInput,
    groupByContainerInput,
    containerGroupOrderSelect,
    containerGroupOrderRow,
  } = elements;

  const checkboxBindings = [
    { key: STORAGE_KEY_OPEN_ON_NEW_TAB, input: openOnNewTabInput },
    { key: STORAGE_KEY_OPEN_ON_EXTERNAL_LINK, input: openOnExternalLinkInput },
    { key: STORAGE_KEY_FOCUS_EXISTING_TAB, input: focusExistingTabInput },
    { key: STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH, input: autoOpenInput },
    { key: STORAGE_KEY_GROUP_BY_CONTAINER, input: groupByContainerInput },
  ];

  let currentSettings = { ...DEFAULT_SETTINGS };

  function syncSubRowState(row, control, disabled) {
    if (control) {
      control.disabled = disabled;
    }
    if (row) {
      if (typeof row.classList?.toggle === "function") {
        row.classList.toggle("setting-row--disabled", disabled);
      } else {
        row.className = disabled
          ? "setting-row setting-row--sub setting-row--disabled"
          : "setting-row setting-row--sub";
      }
    }
  }

  function syncFocusExistingTabControl() {
    syncSubRowState(
      focusExistingTabRow,
      focusExistingTabInput,
      !currentSettings[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]
    );
  }

  function syncContainerGroupOrderControl() {
    const disabled = !currentSettings[STORAGE_KEY_GROUP_BY_CONTAINER];
    if (containerGroupOrderSelect) {
      containerGroupOrderSelect.value =
        currentSettings[STORAGE_KEY_CONTAINER_GROUP_ORDER];
    }
    syncSubRowState(containerGroupOrderRow, containerGroupOrderSelect, disabled);
  }

  function syncControls() {
    for (const { key, input } of checkboxBindings) {
      if (input) {
        input.checked = Boolean(currentSettings[key]);
      }
    }
    syncFocusExistingTabControl();
    syncContainerGroupOrderControl();
  }

  async function saveBooleanSetting(key, input, nextValue) {
    try {
      const saved = await saveSettings(browserApi?.storage?.local, {
        [key]: nextValue,
      });
      if (!saved) {
        throw new Error("Storage unavailable");
      }
      currentSettings[key] = nextValue;
      if (key === STORAGE_KEY_OPEN_ON_EXTERNAL_LINK) {
        syncFocusExistingTabControl();
      }
      if (key === STORAGE_KEY_GROUP_BY_CONTAINER) {
        syncContainerGroupOrderControl();
      }
      showStatus("Saved", false);
    } catch {
      if (input) {
        input.checked = Boolean(currentSettings[key]);
      }
      showStatus("Could not save setting", true);
    }
  }

  async function handlePermissionGatedToggle({
    key,
    input,
    permissionQuery,
    deniedMessage,
  }) {
    const nextValue = Boolean(input.checked);
    // Request optional permissions synchronously before any await to preserve the user gesture.
    if (nextValue) {
      const granted = await requestPermissions(
        browserApi?.permissions,
        permissionQuery
      );
      if (isDestroyed()) {
        return false;
      }
      if (!granted) {
        input.checked = Boolean(currentSettings[key]);
        showStatus(deniedMessage, true);
        return false;
      }
    }

    await saveBooleanSetting(key, input, nextValue);
    return true;
  }

  function handleOpenOnNewTabChange() {
    return handlePermissionGatedToggle({
      key: STORAGE_KEY_OPEN_ON_NEW_TAB,
      input: openOnNewTabInput,
      permissionQuery: { permissions: NEWTAB_OPTIONAL_PERMISSIONS },
      deniedMessage: "Permission is required to open on new tabs",
    });
  }

  async function handleOpenOnExternalLinkChange() {
    const nextValue = Boolean(openOnExternalLinkInput.checked);
    const saved = await handlePermissionGatedToggle({
      key: STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
      input: openOnExternalLinkInput,
      permissionQuery: {
        permissions: EXTERNAL_LINK_OPTIONAL_PERMISSIONS,
        origins: EXTERNAL_LINK_OPTIONAL_ORIGINS,
      },
      deniedMessage: "Permission is required to intercept external links",
    });

    if (
      saved &&
      !nextValue &&
      !isDestroyed() &&
      currentSettings[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK] === false
    ) {
      const permissionsToRemove = currentSettings[STORAGE_KEY_OPEN_ON_NEW_TAB]
        ? EXTERNAL_LINK_REVOCABLE_PERMISSIONS
        : EXTERNAL_LINK_OPTIONAL_PERMISSIONS;
      await removePermissions(browserApi?.permissions, {
        permissions: permissionsToRemove,
        origins: EXTERNAL_LINK_OPTIONAL_ORIGINS,
      });
    }
  }

  function handleFocusExistingTabChange() {
    return saveBooleanSetting(
      STORAGE_KEY_FOCUS_EXISTING_TAB,
      focusExistingTabInput,
      Boolean(focusExistingTabInput?.checked)
    );
  }

  function handleAutoOpenChange() {
    return saveBooleanSetting(
      STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
      autoOpenInput,
      Boolean(autoOpenInput.checked)
    );
  }

  function handleGroupByContainerChange() {
    return saveBooleanSetting(
      STORAGE_KEY_GROUP_BY_CONTAINER,
      groupByContainerInput,
      Boolean(groupByContainerInput.checked)
    );
  }

  async function handleContainerGroupOrderChange() {
    if (!containerGroupOrderSelect) {
      return;
    }
    const candidate = containerGroupOrderSelect.value;
    const nextValue = VALID_CONTAINER_GROUP_ORDERS.includes(candidate)
      ? candidate
      : DEFAULT_SETTINGS[STORAGE_KEY_CONTAINER_GROUP_ORDER];

    try {
      const saved = await saveSettings(browserApi?.storage?.local, {
        [STORAGE_KEY_CONTAINER_GROUP_ORDER]: nextValue,
      });
      if (!saved) {
        throw new Error("Storage unavailable");
      }
      currentSettings[STORAGE_KEY_CONTAINER_GROUP_ORDER] = nextValue;
      showStatus("Saved", false);
    } catch {
      containerGroupOrderSelect.value =
        currentSettings[STORAGE_KEY_CONTAINER_GROUP_ORDER];
      showStatus("Could not save setting", true);
    }
  }

  function handleStorageChanged(changes, areaName) {
    if (areaName !== "local" || !changes) {
      return;
    }

    const { next, changedKeys, changedFromCurrent } = applySettingsChanges(
      currentSettings,
      changes
    );
    currentSettings = /** @type {typeof DEFAULT_SETTINGS} */ (next);

    for (const { key, input } of checkboxBindings) {
      if (input && changedKeys.has(key)) {
        input.checked = Boolean(currentSettings[key]);
      }
    }

    if (
      changedKeys.has(STORAGE_KEY_OPEN_ON_EXTERNAL_LINK) ||
      changedKeys.has(STORAGE_KEY_FOCUS_EXISTING_TAB)
    ) {
      syncFocusExistingTabControl();
    }

    if (
      changedKeys.has(STORAGE_KEY_GROUP_BY_CONTAINER) ||
      changedKeys.has(STORAGE_KEY_CONTAINER_GROUP_ORDER)
    ) {
      syncContainerGroupOrderControl();
    }

    if (changedFromCurrent) {
      showStatus("", false);
    }
  }

  async function reconcilePermissionSetting(key, permissionQuery) {
    if (currentSettings[key] !== true) {
      return;
    }
    const granted = await hasPermissions(browserApi?.permissions, permissionQuery, {
      fallback: true,
    });
    if (!granted) {
      currentSettings[key] = false;
      try {
        await saveSettings(browserApi?.storage?.local, { [key]: false });
      } catch {
        // Ignore persistence errors during startup permission reconciliation
      }
    }
  }

  async function initialize(settings) {
    currentSettings = { ...settings };
    await reconcilePermissionSetting(STORAGE_KEY_OPEN_ON_NEW_TAB, {
      permissions: NEWTAB_OPTIONAL_PERMISSIONS,
    });
    await reconcilePermissionSetting(
      STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
      EXTERNAL_LINK_PERMISSION_QUERY
    );
    syncControls();
  }

  function attachListeners() {
    listeners.addDom(openOnNewTabInput, "change", handleOpenOnNewTabChange);
    listeners.addDom(openOnExternalLinkInput, "change", handleOpenOnExternalLinkChange);
    listeners.addDom(focusExistingTabInput, "change", handleFocusExistingTabChange);
    listeners.addDom(autoOpenInput, "change", handleAutoOpenChange);
    listeners.addDom(groupByContainerInput, "change", handleGroupByContainerChange);
    listeners.addDom(
      containerGroupOrderSelect,
      "change",
      handleContainerGroupOrderChange
    );
    listeners.addEvent(browserApi?.storage?.onChanged, handleStorageChanged);
  }

  return {
    initialize,
    attachListeners,
    getSettings: () => ({ ...currentSettings }),
  };
}
