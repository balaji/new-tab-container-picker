import assert from "node:assert/strict";
import test from "node:test";
import {
  applySettingsChanges,
  CONTAINER_GROUP_ORDER_FIREFOX,
  CONTAINER_GROUP_ORDER_OLDEST_TAB,
  DEFAULT_SETTINGS,
  loadSettings,
  NEW_TAB_MODE_DEFAULT,
  NEW_TAB_MODE_INHERIT_CURRENT,
  NEW_TAB_MODE_PICKER,
  normalizeSettings,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
  STORAGE_KEY_CONTAINER_SHORTCUTS,
  STORAGE_KEY_EXTENSION_ENABLED,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  STORAGE_KEY_NEW_TAB_MODE,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
  STORAGE_KEY_OPEN_ON_NEW_TAB,
  saveSettings,
} from "../src/lib/settings.js";

test("normalizeSettings fills defaults for missing, null, partial, or invalid-type values and migrates legacy openOnNewTab", () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings("invalid"), DEFAULT_SETTINGS);
  assert.deepEqual(DEFAULT_SETTINGS, {
    newTabMode: NEW_TAB_MODE_DEFAULT,
    openOnExternalLink: false,
    focusExistingTabOnExternalLink: false,
    autoOpenSingleMatch: false,
    extensionEnabled: true,
    groupTabsByContainer: false,
    containerGroupOrder: CONTAINER_GROUP_ORDER_FIREFOX,
    containerShortcuts: {},
  });

  assert.deepEqual(
    normalizeSettings({
      [STORAGE_KEY_NEW_TAB_MODE]: "bogus-mode",
      [STORAGE_KEY_OPEN_ON_NEW_TAB]: "yes",
      [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: "yes",
      [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: 1,
      [STORAGE_KEY_GROUP_BY_CONTAINER]: "true",
      [STORAGE_KEY_CONTAINER_GROUP_ORDER]: "bogus-order",
      [STORAGE_KEY_CONTAINER_SHORTCUTS]: ["bad"],
    }),
    DEFAULT_SETTINGS
  );

  // Legacy openOnNewTab: true migrates to "picker" when newTabMode is missing
  assert.equal(
    normalizeSettings({ [STORAGE_KEY_OPEN_ON_NEW_TAB]: true }).newTabMode,
    NEW_TAB_MODE_PICKER
  );
  // Explicit newTabMode takes precedence over legacy openOnNewTab
  assert.equal(
    normalizeSettings({
      [STORAGE_KEY_NEW_TAB_MODE]: NEW_TAB_MODE_INHERIT_CURRENT,
      [STORAGE_KEY_OPEN_ON_NEW_TAB]: true,
    }).newTabMode,
    NEW_TAB_MODE_INHERIT_CURRENT
  );
  assert.equal(
    normalizeSettings({
      [STORAGE_KEY_NEW_TAB_MODE]: NEW_TAB_MODE_DEFAULT,
      [STORAGE_KEY_OPEN_ON_NEW_TAB]: true,
    }).newTabMode,
    NEW_TAB_MODE_DEFAULT
  );

  assert.deepEqual(
    normalizeSettings({
      [STORAGE_KEY_NEW_TAB_MODE]: NEW_TAB_MODE_INHERIT_CURRENT,
      [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: true,
      [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: true,
      [STORAGE_KEY_GROUP_BY_CONTAINER]: true,
      [STORAGE_KEY_CONTAINER_GROUP_ORDER]: CONTAINER_GROUP_ORDER_OLDEST_TAB,
      [STORAGE_KEY_CONTAINER_SHORTCUTS]: {
        "firefox-container-1": " X ",
        "firefox-container-2": "x",
        "firefox-container-3": "ab",
      },
    }),
    {
      newTabMode: NEW_TAB_MODE_INHERIT_CURRENT,
      openOnExternalLink: true,
      focusExistingTabOnExternalLink: false,
      autoOpenSingleMatch: true,
      extensionEnabled: true,
      groupTabsByContainer: true,
      containerGroupOrder: CONTAINER_GROUP_ORDER_OLDEST_TAB,
      containerShortcuts: { "firefox-container-1": "x" },
    }
  );
});

test("loadSettings reads storage keys safely, migrates legacy openOnNewTab, and falls back to defaults on errors", async () => {
  assert.deepEqual(await loadSettings(undefined), DEFAULT_SETTINGS);

  let requestedKeys = null;
  const storage = {
    async get(keys) {
      requestedKeys = keys;
      return {
        [STORAGE_KEY_OPEN_ON_NEW_TAB]: true,
        [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: true,
        [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: true,
        [STORAGE_KEY_GROUP_BY_CONTAINER]: true,
        [STORAGE_KEY_CONTAINER_GROUP_ORDER]: CONTAINER_GROUP_ORDER_OLDEST_TAB,
        [STORAGE_KEY_CONTAINER_SHORTCUTS]: { "firefox-container-1": "x" },
      };
    },
  };
  assert.deepEqual(await loadSettings(storage), {
    newTabMode: NEW_TAB_MODE_PICKER,
    openOnExternalLink: true,
    focusExistingTabOnExternalLink: false,
    autoOpenSingleMatch: true,
    extensionEnabled: true,
    groupTabsByContainer: true,
    containerGroupOrder: CONTAINER_GROUP_ORDER_OLDEST_TAB,
    containerShortcuts: { "firefox-container-1": "x" },
  });
  assert.deepEqual(requestedKeys, [
    STORAGE_KEY_NEW_TAB_MODE,
    STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
    "focusExistingTabOnExternalLink",
    STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
    STORAGE_KEY_EXTENSION_ENABLED,
    STORAGE_KEY_GROUP_BY_CONTAINER,
    STORAGE_KEY_CONTAINER_GROUP_ORDER,
    STORAGE_KEY_CONTAINER_SHORTCUTS,
    STORAGE_KEY_OPEN_ON_NEW_TAB,
  ]);

  const emptyStorage = {
    async get() {
      return {};
    },
  };
  assert.deepEqual(await loadSettings(emptyStorage), DEFAULT_SETTINGS);

  const failingStorage = {
    async get() {
      throw new Error("Storage read failed");
    },
  };
  assert.deepEqual(await loadSettings(failingStorage), DEFAULT_SETTINGS);
});

test("saveSettings persists valid keys, supports legacy openOnNewTab writes, and ignores invalid entries", async () => {
  assert.equal(await saveSettings(undefined, { autoOpenSingleMatch: true }), false);
  assert.equal(await saveSettings({ set() {} }, null), false);

  const writes = [];
  const mockStorage = {
    async set(obj) {
      writes.push(obj);
    },
  };

  assert.equal(
    await saveSettings(mockStorage, {
      unknownKey: true,
      [STORAGE_KEY_NEW_TAB_MODE]: "invalid-mode",
      [STORAGE_KEY_OPEN_ON_NEW_TAB]: "true",
      [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: 1,
      [STORAGE_KEY_CONTAINER_GROUP_ORDER]: "invalid-order",
    }),
    false
  );
  assert.equal(writes.length, 0);

  assert.equal(
    await saveSettings(mockStorage, {
      unknownKey: "ignored",
      [STORAGE_KEY_NEW_TAB_MODE]: NEW_TAB_MODE_INHERIT_CURRENT,
      [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: true,
      [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: true,
      [STORAGE_KEY_CONTAINER_GROUP_ORDER]: CONTAINER_GROUP_ORDER_OLDEST_TAB,
    }),
    true
  );
  assert.equal(
    await saveSettings(mockStorage, {
      [STORAGE_KEY_OPEN_ON_NEW_TAB]: true,
    }),
    true
  );
  assert.deepEqual(writes, [
    {
      newTabMode: NEW_TAB_MODE_INHERIT_CURRENT,
      openOnExternalLink: true,
      autoOpenSingleMatch: true,
      containerGroupOrder: CONTAINER_GROUP_ORDER_OLDEST_TAB,
    },
    {
      newTabMode: NEW_TAB_MODE_PICKER,
    },
  ]);

  const failingStorage = {
    async set() {
      throw new Error("Quota exceeded");
    },
  };
  await assert.rejects(
    saveSettings(failingStorage, { [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: true }),
    /Quota exceeded/
  );
});

test("saveSettings and applySettingsChanges normalize and compare containerShortcuts and legacy openOnNewTab changes", async () => {
  const writes = [];
  const mockStorage = {
    async set(obj) {
      writes.push(obj);
    },
  };

  assert.equal(
    await saveSettings(mockStorage, {
      [STORAGE_KEY_CONTAINER_SHORTCUTS]: { c1: "X", c2: "x", c3: "!" },
    }),
    true
  );
  assert.deepEqual(writes, [{ containerShortcuts: { c1: "x" } }]);

  const unchanged = applySettingsChanges(
    { ...DEFAULT_SETTINGS, containerShortcuts: { c1: "x" } },
    { containerShortcuts: { newValue: { c1: "X" } } }
  );
  assert.equal(unchanged.changedKeys.has(STORAGE_KEY_CONTAINER_SHORTCUTS), true);
  assert.equal(unchanged.changedFromCurrent, false);

  const changed = applySettingsChanges(
    { ...DEFAULT_SETTINGS, containerShortcuts: { c1: "x" } },
    { containerShortcuts: { newValue: { c1: "y" } } }
  );
  assert.equal(changed.changedFromCurrent, true);
  assert.deepEqual(changed.next.containerShortcuts, { c1: "y" });

  const legacyApplied = applySettingsChanges(
    { ...DEFAULT_SETTINGS },
    { [STORAGE_KEY_OPEN_ON_NEW_TAB]: { newValue: true } }
  );
  assert.equal(legacyApplied.changedKeys.has(STORAGE_KEY_NEW_TAB_MODE), true);
  assert.equal(legacyApplied.changedFromCurrent, true);
  assert.equal(legacyApplied.next.newTabMode, NEW_TAB_MODE_PICKER);
});
