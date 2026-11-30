import {
  DEFAULT_SETTINGS,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
  STORAGE_KEY_EXTENSION_ENABLED,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
  STORAGE_KEY_OPEN_ON_NEW_TAB,
  VALID_CONTAINER_GROUP_ORDERS,
  loadSettings,
} from "../lib/settings.js";

/**
 * Manage extension settings state for background new-tab, external-link, and container-grouping features.
 * @param {object} browserApi
 */
export function createSettingsState(browserApi) {
  let openOnNewTab = DEFAULT_SETTINGS[STORAGE_KEY_OPEN_ON_NEW_TAB];
  let openOnExternalLink = DEFAULT_SETTINGS[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK];
  let autoOpenSingleMatch = DEFAULT_SETTINGS[STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH];
  let extensionEnabled = DEFAULT_SETTINGS[STORAGE_KEY_EXTENSION_ENABLED];
  let groupTabsByContainer = DEFAULT_SETTINGS[STORAGE_KEY_GROUP_BY_CONTAINER];
  let containerGroupOrder = DEFAULT_SETTINGS[STORAGE_KEY_CONTAINER_GROUP_ORDER];

  /**
   * Load persisted settings from local storage.
   * @returns {Promise<void>}
   */
  async function init() {
    const settings = await loadSettings(browserApi.storage?.local);
    openOnNewTab = settings[STORAGE_KEY_OPEN_ON_NEW_TAB];
    openOnExternalLink = settings[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK];
    autoOpenSingleMatch = settings[STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH];
    extensionEnabled = settings[STORAGE_KEY_EXTENSION_ENABLED];
    groupTabsByContainer = settings[STORAGE_KEY_GROUP_BY_CONTAINER];
    containerGroupOrder = settings[STORAGE_KEY_CONTAINER_GROUP_ORDER];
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

    if (STORAGE_KEY_OPEN_ON_NEW_TAB in changes) {
      const next = changes[STORAGE_KEY_OPEN_ON_NEW_TAB]?.newValue;
      openOnNewTab =
        typeof next === "boolean"
          ? next
          : DEFAULT_SETTINGS[STORAGE_KEY_OPEN_ON_NEW_TAB];
    }

    if (STORAGE_KEY_OPEN_ON_EXTERNAL_LINK in changes) {
      const next = changes[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]?.newValue;
      openOnExternalLink =
        typeof next === "boolean"
          ? next
          : DEFAULT_SETTINGS[STORAGE_KEY_OPEN_ON_EXTERNAL_LINK];
    }

    if (STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH in changes) {
      const next = changes[STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]?.newValue;
      autoOpenSingleMatch =
        typeof next === "boolean"
          ? next
          : DEFAULT_SETTINGS[STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH];
    }

    if (STORAGE_KEY_EXTENSION_ENABLED in changes) {
      const next = changes[STORAGE_KEY_EXTENSION_ENABLED]?.newValue;
      extensionEnabled =
        typeof next === "boolean"
          ? next
          : DEFAULT_SETTINGS[STORAGE_KEY_EXTENSION_ENABLED];
    }

    if (STORAGE_KEY_GROUP_BY_CONTAINER in changes) {
      const next = changes[STORAGE_KEY_GROUP_BY_CONTAINER]?.newValue;
      groupTabsByContainer =
        typeof next === "boolean"
          ? next
          : DEFAULT_SETTINGS[STORAGE_KEY_GROUP_BY_CONTAINER];
    }

    if (STORAGE_KEY_CONTAINER_GROUP_ORDER in changes) {
      const next = changes[STORAGE_KEY_CONTAINER_GROUP_ORDER]?.newValue;
      containerGroupOrder = VALID_CONTAINER_GROUP_ORDERS.includes(next)
        ? next
        : DEFAULT_SETTINGS[STORAGE_KEY_CONTAINER_GROUP_ORDER];
    }
  }

  return {
    init,
    isExtensionEnabled: () => extensionEnabled,
    // The global on/off switch suspends all automatic interception and grouping
    // while keeping the individual preferences intact for when it is turned back on.
    isNewTabModeEnabled: () => extensionEnabled && openOnNewTab,
    isExternalLinkModeEnabled: () => extensionEnabled && openOnExternalLink,
    isGroupByContainerEnabled: () => extensionEnabled && groupTabsByContainer,
    getContainerGroupOrder: () => containerGroupOrder,
    getSettings: () => ({
      openOnNewTab,
      openOnExternalLink,
      autoOpenSingleMatch,
      extensionEnabled,
      groupTabsByContainer,
      containerGroupOrder,
    }),
    handleStorageChanged,
  };
}
