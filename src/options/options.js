import {
  DEFAULT_SETTINGS,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
  STORAGE_KEY_OPEN_ON_NEW_TAB,
  VALID_CONTAINER_GROUP_ORDERS,
  loadSettings,
  saveSettings,
} from "../lib/settings.js";
import {
  COMMAND_OPEN_PICKER,
  eventToShortcut,
  formatShortcutForDisplay,
  getCommandShortcut,
  isMacPlatform,
  resetCommandShortcut,
  updateCommandShortcut,
} from "../lib/shortcuts.js";

const DEFAULT_STATUS_DURATION_MS = 1800;
export const NEWTAB_OPTIONAL_PERMISSIONS = Object.freeze(["tabs", "sessions"]);
export const EXTERNAL_LINK_OPTIONAL_PERMISSIONS = Object.freeze([
  "tabs",
  "sessions",
  "webRequest",
  "webRequestBlocking",
]);
export const EXTERNAL_LINK_REQUIRED_PERMISSIONS = Object.freeze([
  "tabs",
  "webRequest",
  "webRequestBlocking",
]);
export const EXTERNAL_LINK_REVOCABLE_PERMISSIONS = Object.freeze([
  "webRequest",
  "webRequestBlocking",
]);
export const EXTERNAL_LINK_OPTIONAL_ORIGINS = Object.freeze([
  "http://*/*",
  "https://*/*",
]);

/**
 * Initialize and control the extension options page UI.
 * @param {{
 *   browserApi?: object,
 *   doc?: Document,
 *   win?: Window | null,
 *   isMac?: boolean,
 *   statusDurationMs?: number,
 * }} [deps]
 */
export async function createOptionsController(deps = {}) {
  const doc = deps.doc ?? document;
  const win =
    deps.win !== undefined
      ? deps.win
      : typeof window !== "undefined"
        ? window
        : null;
  const browserApi = deps.browserApi ?? globalThis.browser;
  const resolvedIsMac = deps.isMac ?? isMacPlatform();
  const statusDurationMs = deps.statusDurationMs ?? DEFAULT_STATUS_DURATION_MS;

  const openOnNewTabInput = doc.getElementById("setting-open-on-new-tab");
  const openOnExternalLinkInput = doc.getElementById(
    "setting-open-on-external-link"
  );
  const autoOpenInput = doc.getElementById("setting-auto-open");
  const groupByContainerInput = doc.getElementById(
    "setting-group-by-container"
  );
  const containerGroupOrderSelect = doc.getElementById(
    "setting-container-group-order"
  );
  const containerGroupOrderRow = doc.getElementById(
    "setting-container-group-order-row"
  );
  const shortcutInput = doc.getElementById("setting-shortcut");
  const resetShortcutBtn = doc.getElementById("shortcut-reset");
  const clearShortcutBtn = doc.getElementById("shortcut-clear");
  const statusEl = doc.getElementById("save-status");

  const checkboxBindings = [
    { key: STORAGE_KEY_OPEN_ON_NEW_TAB, input: openOnNewTabInput },
    { key: STORAGE_KEY_OPEN_ON_EXTERNAL_LINK, input: openOnExternalLinkInput },
    { key: STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH, input: autoOpenInput },
    { key: STORAGE_KEY_GROUP_BY_CONTAINER, input: groupByContainerInput },
  ];

  const canCustomizeShortcut = typeof browserApi?.commands?.update === "function";
  const canResetShortcut = typeof browserApi?.commands?.reset === "function";

  let currentSettings = { ...DEFAULT_SETTINGS };
  let currentShortcut = "";
  let isRecording = false;
  let statusTimer = null;
  let destroyed = false;

  function showStatus(text, isError = false) {
    if (!statusEl) {
      return;
    }
    clearTimeout(statusTimer);
    statusEl.textContent = text;
    statusEl.className = isError
      ? "save-status save-status--error"
      : "save-status";
    if (text && statusDurationMs > 0) {
      statusTimer = setTimeout(() => {
        if (!destroyed && statusEl) {
          statusEl.textContent = "";
          statusEl.className = "save-status";
        }
      }, statusDurationMs);
    }
  }

  function syncContainerGroupOrderControl() {
    const disabled = !currentSettings[STORAGE_KEY_GROUP_BY_CONTAINER];
    if (containerGroupOrderSelect) {
      containerGroupOrderSelect.value =
        currentSettings[STORAGE_KEY_CONTAINER_GROUP_ORDER];
      containerGroupOrderSelect.disabled = disabled;
    }
    if (containerGroupOrderRow) {
      if (typeof containerGroupOrderRow.classList?.toggle === "function") {
        containerGroupOrderRow.classList.toggle(
          "setting-row--disabled",
          disabled
        );
      } else {
        containerGroupOrderRow.className = disabled
          ? "setting-row setting-row--sub setting-row--disabled"
          : "setting-row setting-row--sub";
      }
    }
  }

  function syncCheckboxes() {
    for (const { key, input } of checkboxBindings) {
      if (input) {
        input.checked = Boolean(currentSettings[key]);
      }
    }
    syncContainerGroupOrderControl();
  }

  function syncShortcutInput() {
    if (shortcutInput) {
      if (isRecording) {
        shortcutInput.value = "";
        shortcutInput.placeholder = "Press shortcut\u2026";
        if (shortcutInput.dataset) {
          shortcutInput.dataset.recording = "true";
        }
      } else {
        shortcutInput.value = formatShortcutForDisplay(currentShortcut, {
          isMac: resolvedIsMac,
        });
        shortcutInput.placeholder = "";
        if (shortcutInput.dataset) {
          delete shortcutInput.dataset.recording;
        }
      }
      shortcutInput.disabled = !canCustomizeShortcut;
    }

    if (resetShortcutBtn) {
      resetShortcutBtn.disabled = !canResetShortcut;
    }
    if (clearShortcutBtn) {
      clearShortcutBtn.disabled = !canCustomizeShortcut || !currentShortcut;
    }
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

  async function handleOpenOnNewTabChange() {
    const nextValue = Boolean(openOnNewTabInput.checked);

    // Request optional permissions synchronously before any await to preserve the user gesture.
    if (nextValue && typeof browserApi?.permissions?.request === "function") {
      let granted = false;
      try {
        granted = Boolean(
          await browserApi.permissions.request({
            permissions: [...NEWTAB_OPTIONAL_PERMISSIONS],
          })
        );
      } catch {
        granted = false;
      }
      if (destroyed) {
        return;
      }
      if (!granted) {
        openOnNewTabInput.checked = Boolean(
          currentSettings[STORAGE_KEY_OPEN_ON_NEW_TAB]
        );
        showStatus("Permission is required to open on new tabs", true);
        return;
      }
    }

    await saveBooleanSetting(
      STORAGE_KEY_OPEN_ON_NEW_TAB,
      openOnNewTabInput,
      nextValue
    );
  }

  async function handleOpenOnExternalLinkChange() {
    const nextValue = Boolean(openOnExternalLinkInput.checked);

    // Request optional permissions synchronously before any await to preserve the user gesture.
    if (nextValue && typeof browserApi?.permissions?.request === "function") {
      let granted = false;
      try {
        granted = Boolean(
          await browserApi.permissions.request({
            permissions: [...EXTERNAL_LINK_OPTIONAL_PERMISSIONS],
            origins: [...EXTERNAL_LINK_OPTIONAL_ORIGINS],
          })
        );
      } catch {
        granted = false;
      }
      if (destroyed) {
        return;
      }
      if (!granted) {
        openOnExternalLinkInput.checked = Boolean(
          currentSettings[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]
        );
        showStatus("Permission is required to intercept external links", true);
        return;
      }
    }

    await saveBooleanSetting(
      STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
      openOnExternalLinkInput,
      nextValue
    );

    if (
      !nextValue &&
      !destroyed &&
      currentSettings[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK] === false &&
      typeof browserApi?.permissions?.remove === "function"
    ) {
      const permissionsToRemove = currentSettings[STORAGE_KEY_OPEN_ON_NEW_TAB]
        ? [...EXTERNAL_LINK_REVOCABLE_PERMISSIONS]
        : [...EXTERNAL_LINK_OPTIONAL_PERMISSIONS];
      try {
        await browserApi.permissions.remove({
          permissions: permissionsToRemove,
          origins: [...EXTERNAL_LINK_OPTIONAL_ORIGINS],
        });
      } catch {
        // Setting is already disabled even if permission removal fails
      }
    }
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

    let changedFromCurrent = false;
    for (const { key, input } of checkboxBindings) {
      if (key in changes) {
        const next = changes[key]?.newValue;
        const resolved =
          typeof next === "boolean" ? next : DEFAULT_SETTINGS[key];
        if (currentSettings[key] !== resolved) {
          changedFromCurrent = true;
        }
        currentSettings[key] = resolved;
        if (input) {
          input.checked = resolved;
        }
      }
    }

    if (STORAGE_KEY_CONTAINER_GROUP_ORDER in changes) {
      const next = changes[STORAGE_KEY_CONTAINER_GROUP_ORDER]?.newValue;
      const resolved = VALID_CONTAINER_GROUP_ORDERS.includes(next)
        ? next
        : DEFAULT_SETTINGS[STORAGE_KEY_CONTAINER_GROUP_ORDER];
      if (currentSettings[STORAGE_KEY_CONTAINER_GROUP_ORDER] !== resolved) {
        changedFromCurrent = true;
      }
      currentSettings[STORAGE_KEY_CONTAINER_GROUP_ORDER] = resolved;
    }

    if (
      STORAGE_KEY_GROUP_BY_CONTAINER in changes ||
      STORAGE_KEY_CONTAINER_GROUP_ORDER in changes
    ) {
      syncContainerGroupOrderControl();
    }

    if (changedFromCurrent) {
      showStatus("", false);
    }
  }

  function startRecording() {
    if (!canCustomizeShortcut || isRecording) {
      return;
    }
    isRecording = true;
    syncShortcutInput();
  }

  function stopRecording() {
    if (!isRecording) {
      return;
    }
    isRecording = false;
    syncShortcutInput();
  }

  async function handleShortcutKeyDown(event) {
    if (!canCustomizeShortcut || event.key === "Tab") {
      return;
    }

    if (!isRecording) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault?.();
        startRecording();
      }
      return;
    }

    event.preventDefault?.();
    event.stopPropagation?.();

    const parsed = eventToShortcut(event, { isMac: resolvedIsMac });
    if (parsed.status === "cancel") {
      isRecording = false;
      syncShortcutInput();
      shortcutInput?.blur?.();
      showStatus("", false);
      return;
    }

    if (parsed.status === "modifier-only") {
      return;
    }

    if (parsed.status === "invalid") {
      showStatus(parsed.error, true);
      return;
    }

    try {
      const saved = await updateCommandShortcut(
        browserApi?.commands,
        parsed.shortcut,
        COMMAND_OPEN_PICKER
      );
      if (destroyed) {
        return;
      }
      currentShortcut = saved;
      isRecording = false;
      syncShortcutInput();
      shortcutInput?.blur?.();
      showStatus("Shortcut saved", false);
    } catch (error) {
      if (!destroyed) {
        showStatus(
          error?.message ||
            "Firefox rejected that shortcut. Try another combination.",
          true
        );
      }
    }
  }

  async function handleResetShortcut() {
    if (!canResetShortcut) {
      return;
    }
    try {
      const resetValue = await resetCommandShortcut(
        browserApi?.commands,
        COMMAND_OPEN_PICKER
      );
      if (destroyed) {
        return;
      }
      currentShortcut = resetValue;
      isRecording = false;
      syncShortcutInput();
      showStatus("Shortcut reset to default", false);
    } catch {
      if (!destroyed) {
        showStatus("Could not reset shortcut", true);
      }
    }
  }

  async function handleClearShortcut() {
    if (!canCustomizeShortcut) {
      return;
    }
    try {
      await updateCommandShortcut(
        browserApi?.commands,
        "",
        COMMAND_OPEN_PICKER
      );
      if (destroyed) {
        return;
      }
      currentShortcut = "";
      isRecording = false;
      syncShortcutInput();
      showStatus("Shortcut cleared", false);
    } catch {
      if (!destroyed) {
        showStatus("Could not clear shortcut", true);
      }
    }
  }

  async function handleWindowFocus() {
    if (
      destroyed ||
      isRecording ||
      typeof browserApi?.commands?.getAll !== "function"
    ) {
      return;
    }
    const latest = await getCommandShortcut(
      browserApi.commands,
      COMMAND_OPEN_PICKER
    );
    if (!destroyed && !isRecording && latest !== currentShortcut) {
      currentShortcut = latest;
      syncShortcutInput();
    }
  }

  const [settings, activeShortcut] = await Promise.all([
    loadSettings(browserApi?.storage?.local),
    getCommandShortcut(browserApi?.commands, COMMAND_OPEN_PICKER),
  ]);
  currentSettings = settings;
  currentShortcut = activeShortcut;

  if (
    currentSettings[STORAGE_KEY_OPEN_ON_NEW_TAB] === true &&
    typeof browserApi?.permissions?.contains === "function"
  ) {
    try {
      const granted = await browserApi.permissions.contains({
        permissions: [...NEWTAB_OPTIONAL_PERMISSIONS],
      });
      if (!granted) {
        currentSettings[STORAGE_KEY_OPEN_ON_NEW_TAB] = false;
        await saveSettings(browserApi?.storage?.local, {
          [STORAGE_KEY_OPEN_ON_NEW_TAB]: false,
        }).catch(() => {});
      }
    } catch {
      // Ignore permission check failures
    }
  }

  if (
    currentSettings[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK] === true &&
    typeof browserApi?.permissions?.contains === "function"
  ) {
    try {
      const granted = await browserApi.permissions.contains({
        permissions: [...EXTERNAL_LINK_REQUIRED_PERMISSIONS],
        origins: [...EXTERNAL_LINK_OPTIONAL_ORIGINS],
      });
      if (!granted) {
        currentSettings[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK] = false;
        await saveSettings(browserApi?.storage?.local, {
          [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: false,
        }).catch(() => {});
      }
    } catch {
      // Ignore permission check failures
    }
  }

  syncCheckboxes();
  syncShortcutInput();

  if (!destroyed) {
    openOnNewTabInput?.addEventListener("change", handleOpenOnNewTabChange);
    openOnExternalLinkInput?.addEventListener(
      "change",
      handleOpenOnExternalLinkChange
    );
    autoOpenInput?.addEventListener("change", handleAutoOpenChange);
    groupByContainerInput?.addEventListener(
      "change",
      handleGroupByContainerChange
    );
    containerGroupOrderSelect?.addEventListener(
      "change",
      handleContainerGroupOrderChange
    );
    shortcutInput?.addEventListener("focus", startRecording);
    shortcutInput?.addEventListener("click", startRecording);
    shortcutInput?.addEventListener("blur", stopRecording);
    shortcutInput?.addEventListener("keydown", handleShortcutKeyDown);
    resetShortcutBtn?.addEventListener("click", handleResetShortcut);
    clearShortcutBtn?.addEventListener("click", handleClearShortcut);
    win?.addEventListener?.("focus", handleWindowFocus);
    browserApi?.storage?.onChanged?.addListener?.(handleStorageChanged);
  }

  return {
    getState: () => ({
      ...currentSettings,
      shortcut: currentShortcut,
    }),
    destroy() {
      destroyed = true;
      clearTimeout(statusTimer);
      openOnNewTabInput?.removeEventListener(
        "change",
        handleOpenOnNewTabChange
      );
      openOnExternalLinkInput?.removeEventListener(
        "change",
        handleOpenOnExternalLinkChange
      );
      autoOpenInput?.removeEventListener("change", handleAutoOpenChange);
      groupByContainerInput?.removeEventListener(
        "change",
        handleGroupByContainerChange
      );
      containerGroupOrderSelect?.removeEventListener(
        "change",
        handleContainerGroupOrderChange
      );
      shortcutInput?.removeEventListener("focus", startRecording);
      shortcutInput?.removeEventListener("click", startRecording);
      shortcutInput?.removeEventListener("blur", stopRecording);
      shortcutInput?.removeEventListener("keydown", handleShortcutKeyDown);
      resetShortcutBtn?.removeEventListener("click", handleResetShortcut);
      clearShortcutBtn?.removeEventListener("click", handleClearShortcut);
      win?.removeEventListener?.("focus", handleWindowFocus);
      browserApi?.storage?.onChanged?.removeListener?.(handleStorageChanged);
    },
  };
}

if (
  typeof document !== "undefined" &&
  document.getElementById("setting-auto-open")
) {
  createOptionsController();
}
