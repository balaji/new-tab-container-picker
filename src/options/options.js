import { createListenerRegistry } from "../lib/async.js";
import {
  EXTERNAL_LINK_OPTIONAL_ORIGINS,
  EXTERNAL_LINK_OPTIONAL_PERMISSIONS,
  EXTERNAL_LINK_REQUIRED_PERMISSIONS,
  EXTERNAL_LINK_REVOCABLE_PERMISSIONS,
  NEWTAB_INHERIT_OPTIONAL_PERMISSIONS,
  NEWTAB_OPTIONAL_PERMISSIONS,
} from "../lib/permissions.js";
import { loadSettings } from "../lib/settings.js";
import {
  COMMAND_OPEN_PICKER,
  getCommandShortcut,
  isMacPlatform,
} from "../lib/shortcuts.js";
import { createSettingsForm } from "./settings-form.js";
import { createShortcutController } from "./shortcut-controller.js";

const DEFAULT_STATUS_DURATION_MS = 1800;

export {
  EXTERNAL_LINK_OPTIONAL_ORIGINS,
  EXTERNAL_LINK_OPTIONAL_PERMISSIONS,
  EXTERNAL_LINK_REQUIRED_PERMISSIONS,
  EXTERNAL_LINK_REVOCABLE_PERMISSIONS,
  NEWTAB_INHERIT_OPTIONAL_PERMISSIONS,
  NEWTAB_OPTIONAL_PERMISSIONS,
};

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
    deps.win !== undefined ? deps.win : typeof window !== "undefined" ? window : null;
  const browserApi = deps.browserApi ?? globalThis.browser;
  const resolvedIsMac = deps.isMac ?? isMacPlatform();
  const statusDurationMs = deps.statusDurationMs ?? DEFAULT_STATUS_DURATION_MS;

  const newTabModeSelect = doc.getElementById("setting-new-tab-mode");
  const openOnExternalLinkInput = doc.getElementById("setting-open-on-external-link");
  const focusExistingTabInput = doc.getElementById("setting-focus-existing-tab");
  const focusExistingTabRow = doc.getElementById("setting-focus-existing-tab-row");
  const autoOpenInput = doc.getElementById("setting-auto-open");
  const groupByContainerInput = doc.getElementById("setting-group-by-container");
  const containerGroupOrderSelect = doc.getElementById("setting-container-group-order");
  const containerGroupOrderRow = doc.getElementById(
    "setting-container-group-order-row"
  );
  const shortcutInput = doc.getElementById("setting-shortcut");
  const resetShortcutBtn = doc.getElementById("shortcut-reset");
  const clearShortcutBtn = doc.getElementById("shortcut-clear");
  const statusEl = doc.getElementById("save-status");

  const listeners = createListenerRegistry();
  let statusTimer = null;
  let destroyed = false;

  function showStatus(text, isError = false) {
    if (!statusEl) {
      return;
    }
    clearTimeout(statusTimer);
    statusEl.textContent = text;
    statusEl.className = isError ? "save-status save-status--error" : "save-status";
    if (text && statusDurationMs > 0) {
      statusTimer = setTimeout(() => {
        if (!destroyed && statusEl) {
          statusEl.textContent = "";
          statusEl.className = "save-status";
        }
      }, statusDurationMs);
    }
  }

  const settingsForm = createSettingsForm({
    browserApi,
    elements: {
      newTabModeSelect,
      openOnExternalLinkInput,
      focusExistingTabInput,
      focusExistingTabRow,
      autoOpenInput,
      groupByContainerInput,
      containerGroupOrderSelect,
      containerGroupOrderRow,
    },
    showStatus,
    listeners,
    isDestroyed: () => destroyed,
  });

  const shortcutController = createShortcutController({
    browserApi,
    shortcutInput,
    resetShortcutBtn,
    clearShortcutBtn,
    win,
    isMac: resolvedIsMac,
    showStatus,
    listeners,
    isDestroyed: () => destroyed,
  });

  const [settings, activeShortcut] = await Promise.all([
    loadSettings(browserApi?.storage?.local),
    getCommandShortcut(browserApi?.commands, COMMAND_OPEN_PICKER),
  ]);

  await settingsForm.initialize(settings);
  shortcutController.setShortcut(activeShortcut);

  if (!destroyed) {
    settingsForm.attachListeners();
    shortcutController.attachListeners();
  }

  return {
    getState: () => ({
      ...settingsForm.getSettings(),
      shortcut: shortcutController.getShortcut(),
    }),
    destroy() {
      destroyed = true;
      clearTimeout(statusTimer);
      listeners.clear();
    },
  };
}

if (typeof document !== "undefined" && document.getElementById("setting-auto-open")) {
  createOptionsController();
}
