import {
  applySettingsChanges,
  DEFAULT_SETTINGS,
  loadSettings,
  NEW_TAB_MODE_DEFAULT,
  NEW_TAB_MODE_INHERIT_CURRENT,
  NEW_TAB_MODE_PICKER,
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
  STORAGE_KEY_EXTENSION_ENABLED,
  STORAGE_KEY_FOCUS_EXISTING_TAB,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  STORAGE_KEY_NEW_TAB_MODE,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
} from "../lib/settings.js";

/**
 * Manage extension settings state for background new-tab, external-link, and container-grouping features.
 * @param {object} browserApi
 */
export function createSettingsState(browserApi) {
  let current = { ...DEFAULT_SETTINGS };

  /**
   * Load persisted settings from local storage.
   * @returns {Promise<void>}
   */
  async function init() {
    current = await loadSettings(browserApi.storage?.local);
  }

  /**
   * Apply local storage setting updates.
   * @param {Record<string, { newValue?: unknown }>} changes
   * @param {string} areaName
   */
  function handleStorageChanged(changes, areaName) {
    if (areaName !== "local" || !changes) {
      return;
    }
    current = /** @type {typeof DEFAULT_SETTINGS} */ (
      applySettingsChanges(current, changes).next
    );
  }

  function getNewTabMode() {
    if (!current[STORAGE_KEY_EXTENSION_ENABLED]) {
      return NEW_TAB_MODE_DEFAULT;
    }
    return String(current[STORAGE_KEY_NEW_TAB_MODE]);
  }

  return {
    init,
    isExtensionEnabled: () => Boolean(current[STORAGE_KEY_EXTENSION_ENABLED]),
    // The global on/off switch suspends all automatic interception and grouping
    // while keeping the individual preferences intact for when it is turned back on.
    getNewTabMode,
    isNewTabModeEnabled: () => getNewTabMode() !== NEW_TAB_MODE_DEFAULT,
    isNewTabPickerModeEnabled: () => getNewTabMode() === NEW_TAB_MODE_PICKER,
    isNewTabInheritModeEnabled: () => getNewTabMode() === NEW_TAB_MODE_INHERIT_CURRENT,
    isExternalLinkModeEnabled: () =>
      Boolean(
        current[STORAGE_KEY_EXTENSION_ENABLED] &&
          current[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]
      ),
    isFocusExistingTabEnabled: () =>
      Boolean(
        current[STORAGE_KEY_EXTENSION_ENABLED] &&
          current[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK] &&
          current[STORAGE_KEY_FOCUS_EXISTING_TAB]
      ),
    isGroupByContainerEnabled: () =>
      Boolean(
        current[STORAGE_KEY_EXTENSION_ENABLED] &&
          current[STORAGE_KEY_GROUP_BY_CONTAINER]
      ),
    getContainerGroupOrder: () => String(current[STORAGE_KEY_CONTAINER_GROUP_ORDER]),
    getSettings: () => ({ ...current }),
    handleStorageChanged,
  };
}
