export const STORAGE_KEY_OPEN_ON_NEW_TAB = "openOnNewTab";
export const STORAGE_KEY_OPEN_ON_EXTERNAL_LINK = "openOnExternalLink";
export const STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH = "autoOpenSingleMatch";
export const STORAGE_KEY_EXTENSION_ENABLED = "extensionEnabled";
export const STORAGE_KEY_GROUP_BY_CONTAINER = "groupTabsByContainer";
export const STORAGE_KEY_CONTAINER_GROUP_ORDER = "containerGroupOrder";

export const CONTAINER_GROUP_ORDER_FIREFOX = "container-order";
export const CONTAINER_GROUP_ORDER_OLDEST_TAB = "oldest-tab";
export const VALID_CONTAINER_GROUP_ORDERS = Object.freeze([
  CONTAINER_GROUP_ORDER_FIREFOX,
  CONTAINER_GROUP_ORDER_OLDEST_TAB,
]);

export const DEFAULT_SETTINGS = Object.freeze({
  [STORAGE_KEY_OPEN_ON_NEW_TAB]: false,
  [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: false,
  [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: false,
  [STORAGE_KEY_EXTENSION_ENABLED]: true,
  [STORAGE_KEY_GROUP_BY_CONTAINER]: false,
  [STORAGE_KEY_CONTAINER_GROUP_ORDER]: CONTAINER_GROUP_ORDER_FIREFOX,
});

const BOOLEAN_SETTING_KEYS = [
  STORAGE_KEY_OPEN_ON_NEW_TAB,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_EXTENSION_ENABLED,
  STORAGE_KEY_GROUP_BY_CONTAINER,
];

const SETTING_KEYS = [
  ...BOOLEAN_SETTING_KEYS,
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
];

/**
 * Normalize a single setting value according to its key's schema, falling back to DEFAULT_SETTINGS.
 * @param {string} key
 * @param {unknown} rawValue
 * @returns {boolean | string}
 */
export function normalizeSettingValue(key, rawValue) {
  if (key === STORAGE_KEY_CONTAINER_GROUP_ORDER) {
    return VALID_CONTAINER_GROUP_ORDERS.includes(rawValue)
      ? /** @type {string} */ (rawValue)
      : DEFAULT_SETTINGS[STORAGE_KEY_CONTAINER_GROUP_ORDER];
  }
  if (BOOLEAN_SETTING_KEYS.includes(key)) {
    return typeof rawValue === "boolean" ? rawValue : DEFAULT_SETTINGS[key];
  }
  return rawValue;
}

/**
 * Normalize a raw settings record into a validated settings object with defaults.
 * @param {unknown} raw
 * @returns {{ openOnNewTab: boolean, openOnExternalLink: boolean, autoOpenSingleMatch: boolean, extensionEnabled: boolean, groupTabsByContainer: boolean, containerGroupOrder: string }}
 */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const result = {};
  for (const key of SETTING_KEYS) {
    result[key] = normalizeSettingValue(key, source[key]);
  }
  return /** @type {{ openOnNewTab: boolean, openOnExternalLink: boolean, autoOpenSingleMatch: boolean, extensionEnabled: boolean, groupTabsByContainer: boolean, containerGroupOrder: string }} */ (
    result
  );
}

/**
 * Apply WebExtension `storage.onChanged` updates to a settings snapshot.
 * @param {Record<string, unknown>} current
 * @param {Record<string, { newValue?: unknown }> | null | undefined} changes
 * @returns {{ next: Record<string, unknown>, changedKeys: Set<string>, changedFromCurrent: boolean }}
 */
export function applySettingsChanges(current, changes) {
  const next = { ...current };
  const changedKeys = new Set();
  let changedFromCurrent = false;

  if (!changes || typeof changes !== "object") {
    return { next, changedKeys, changedFromCurrent };
  }

  for (const key of SETTING_KEYS) {
    if (key in changes) {
      const resolved = normalizeSettingValue(key, changes[key]?.newValue);
      if (next[key] !== resolved) {
        changedFromCurrent = true;
      }
      next[key] = resolved;
      changedKeys.add(key);
    }
  }

  return { next, changedKeys, changedFromCurrent };
}

/**
 * Load extension settings from a WebExtension storage area, falling back to defaults.
 * @param {{ get?: (keys: string[]) => Promise<Record<string, unknown>> } | undefined} storageArea
 * @returns {Promise<{ openOnNewTab: boolean, openOnExternalLink: boolean, autoOpenSingleMatch: boolean, extensionEnabled: boolean, groupTabsByContainer: boolean, containerGroupOrder: string }>}
 */
export async function loadSettings(storageArea) {
  if (typeof storageArea?.get !== "function") {
    return { ...DEFAULT_SETTINGS };
  }

  try {
    const stored = await storageArea.get(SETTING_KEYS);
    return normalizeSettings(stored);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Persist known valid setting updates to a WebExtension storage area.
 * Returns true if storage.set was called with at least one valid setting, false otherwise.
 * @param {{ set?: (items: Record<string, unknown>) => Promise<void> } | undefined} storageArea
 * @param {Record<string, unknown>} partial
 * @returns {Promise<boolean>}
 */
export async function saveSettings(storageArea, partial) {
  if (
    !partial ||
    typeof partial !== "object" ||
    typeof storageArea?.set !== "function"
  ) {
    return false;
  }

  const updates = {};
  for (const key of BOOLEAN_SETTING_KEYS) {
    if (typeof partial[key] === "boolean") {
      updates[key] = partial[key];
    }
  }

  if (
    VALID_CONTAINER_GROUP_ORDERS.includes(
      partial[STORAGE_KEY_CONTAINER_GROUP_ORDER]
    )
  ) {
    updates[STORAGE_KEY_CONTAINER_GROUP_ORDER] =
      partial[STORAGE_KEY_CONTAINER_GROUP_ORDER];
  }

  if (Object.keys(updates).length === 0) {
    return false;
  }

  await storageArea.set(updates);
  return true;
}
