import {
  EXTERNAL_LINK_OPTIONAL_ORIGINS,
  EXTERNAL_LINK_OPTIONAL_PERMISSIONS,
  EXTERNAL_LINK_PERMISSION_QUERY,
  EXTERNAL_LINK_REVOCABLE_PERMISSIONS,
  EXTERNAL_LINK_REVOCABLE_WITH_INHERIT_PERMISSIONS,
  hasPermissions,
  NEWTAB_INHERIT_OPTIONAL_PERMISSIONS,
  NEWTAB_OPTIONAL_PERMISSIONS,
  removePermissions,
  requestPermissions,
} from "../lib/permissions.js";
import {
  applySettingsChanges,
  DEFAULT_SETTINGS,
  NEW_TAB_MODE_DEFAULT,
  NEW_TAB_MODE_INHERIT_CURRENT,
  NEW_TAB_MODE_PICKER,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
  STORAGE_KEY_FOCUS_EXISTING_TAB,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  STORAGE_KEY_NEW_TAB_MODE,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
  saveSettings,
  VALID_CONTAINER_GROUP_ORDERS,
  VALID_NEW_TAB_MODES,
} from "../lib/settings.js";

/**
 * Manage options-page checkboxes, selects, optional permission prompts,
 * and live storage synchronization.
 * @param {{
 *   browserApi?: object,
 *   elements: {
 *     newTabModeSelect?: HTMLSelectElement | null,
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
    newTabModeSelect,
    openOnExternalLinkInput,
    focusExistingTabInput,
    focusExistingTabRow,
    autoOpenInput,
    groupByContainerInput,
    containerGroupOrderSelect,
    containerGroupOrderRow,
  } = elements;

  const checkboxBindings = [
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

  function syncNewTabModeControl() {
    if (newTabModeSelect) {
      newTabModeSelect.value = currentSettings[STORAGE_KEY_NEW_TAB_MODE];
    }
  }

  function syncControls() {
    syncNewTabModeControl();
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

  function getRequiredPermissionsForNewTabMode(mode) {
    if (mode === NEW_TAB_MODE_PICKER) {
      return NEWTAB_OPTIONAL_PERMISSIONS;
    }
    if (mode === NEW_TAB_MODE_INHERIT_CURRENT) {
      return NEWTAB_INHERIT_OPTIONAL_PERMISSIONS;
    }
    return null;
  }

  async function handleNewTabModeChange() {
    if (!newTabModeSelect) {
      return;
    }
    const candidate = newTabModeSelect.value;
    const nextMode = VALID_NEW_TAB_MODES.includes(candidate)
      ? candidate
      : NEW_TAB_MODE_DEFAULT;

    const requiredPerms = getRequiredPermissionsForNewTabMode(nextMode);
    if (requiredPerms) {
      // Request optional permissions synchronously before any await to preserve the user gesture.
      const granted = await requestPermissions(browserApi?.permissions, {
        permissions: requiredPerms,
      });
      if (isDestroyed()) {
        return;
      }
      if (!granted) {
        newTabModeSelect.value = currentSettings[STORAGE_KEY_NEW_TAB_MODE];
        showStatus("Permission is required to customize new tabs", true);
        return;
      }
    }

    try {
      const saved = await saveSettings(browserApi?.storage?.local, {
        [STORAGE_KEY_NEW_TAB_MODE]: nextMode,
      });
      if (!saved) {
        throw new Error("Storage unavailable");
      }
      currentSettings[STORAGE_KEY_NEW_TAB_MODE] = nextMode;
      showStatus("Saved", false);
    } catch {
      newTabModeSelect.value = currentSettings[STORAGE_KEY_NEW_TAB_MODE];
      showStatus("Could not save setting", true);
    }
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
      const newTabMode = currentSettings[STORAGE_KEY_NEW_TAB_MODE];
      const permissionsToRemove =
        newTabMode === NEW_TAB_MODE_PICKER
          ? EXTERNAL_LINK_REVOCABLE_PERMISSIONS
          : newTabMode === NEW_TAB_MODE_INHERIT_CURRENT
            ? EXTERNAL_LINK_REVOCABLE_WITH_INHERIT_PERMISSIONS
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

    if (changedKeys.has(STORAGE_KEY_NEW_TAB_MODE)) {
      syncNewTabModeControl();
    }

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

  async function reconcilePermissionSetting(
    key,
    permissionQuery,
    fallbackValue = false
  ) {
    if (currentSettings[key] === fallbackValue) {
      return;
    }
    const granted = await hasPermissions(browserApi?.permissions, permissionQuery, {
      fallback: true,
    });
    if (!granted) {
      currentSettings[key] = fallbackValue;
      try {
        await saveSettings(browserApi?.storage?.local, { [key]: fallbackValue });
      } catch {
        // Ignore persistence errors during startup permission reconciliation
      }
    }
  }

  async function initialize(settings) {
    currentSettings = { ...settings };
    const newTabMode = currentSettings[STORAGE_KEY_NEW_TAB_MODE];
    const requiredNewTabPerms = getRequiredPermissionsForNewTabMode(newTabMode);
    if (requiredNewTabPerms) {
      await reconcilePermissionSetting(
        STORAGE_KEY_NEW_TAB_MODE,
        { permissions: requiredNewTabPerms },
        NEW_TAB_MODE_DEFAULT
      );
    }
    await reconcilePermissionSetting(
      STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
      EXTERNAL_LINK_PERMISSION_QUERY,
      false
    );
    syncControls();
  }

  function attachListeners() {
    listeners.addDom(newTabModeSelect, "change", handleNewTabModeChange);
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
