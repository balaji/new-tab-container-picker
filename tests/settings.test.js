import test from "node:test";
import assert from "node:assert/strict";
import {
  CONTAINER_GROUP_ORDER_FIREFOX,
  CONTAINER_GROUP_ORDER_OLDEST_TAB,
  DEFAULT_SETTINGS,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
  STORAGE_KEY_EXTENSION_ENABLED,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
  STORAGE_KEY_OPEN_ON_NEW_TAB,
  loadSettings,
  normalizeSettings,
  saveSettings,
} from "../src/lib/settings.js";

test("normalizeSettings fills defaults for missing, null, partial, or invalid-type values", () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings("invalid"), DEFAULT_SETTINGS);
  assert.deepEqual(DEFAULT_SETTINGS, {
    openOnNewTab: false,
    openOnExternalLink: false,
    autoOpenSingleMatch: false,
    extensionEnabled: true,
    groupTabsByContainer: false,
    containerGroupOrder: CONTAINER_GROUP_ORDER_FIREFOX,
  });

  assert.deepEqual(
    normalizeSettings({
      [STORAGE_KEY_OPEN_ON_NEW_TAB]: "yes",
      [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: "yes",
      [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: 1,
      [STORAGE_KEY_GROUP_BY_CONTAINER]: "true",
      [STORAGE_KEY_CONTAINER_GROUP_ORDER]: "bogus-order",
    }),
    DEFAULT_SETTINGS
  );

  assert.deepEqual(
    normalizeSettings({
      [STORAGE_KEY_OPEN_ON_NEW_TAB]: true,
      [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: true,
      [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: true,
      [STORAGE_KEY_GROUP_BY_CONTAINER]: true,
      [STORAGE_KEY_CONTAINER_GROUP_ORDER]: CONTAINER_GROUP_ORDER_OLDEST_TAB,
    }),
    {
      openOnNewTab: true,
      openOnExternalLink: true,
      autoOpenSingleMatch: true,
      extensionEnabled: true,
      groupTabsByContainer: true,
      containerGroupOrder: CONTAINER_GROUP_ORDER_OLDEST_TAB,
    }
  );
});

test("loadSettings reads storage keys safely and falls back to defaults on errors", async () => {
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
      };
    },
  };
  assert.deepEqual(await loadSettings(storage), {
    openOnNewTab: true,
    openOnExternalLink: true,
    autoOpenSingleMatch: true,
    extensionEnabled: true,
    groupTabsByContainer: true,
    containerGroupOrder: CONTAINER_GROUP_ORDER_OLDEST_TAB,
  });
  assert.deepEqual(requestedKeys, [
    STORAGE_KEY_OPEN_ON_NEW_TAB,
    STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
    STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
    STORAGE_KEY_EXTENSION_ENABLED,
    STORAGE_KEY_GROUP_BY_CONTAINER,
    STORAGE_KEY_CONTAINER_GROUP_ORDER,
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

test("saveSettings persists valid boolean keys and ignores invalid or unknown entries", async () => {
  assert.equal(
    await saveSettings(undefined, { autoOpenSingleMatch: true }),
    false
  );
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
      [STORAGE_KEY_OPEN_ON_NEW_TAB]: true,
      [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: true,
      [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: true,
      [STORAGE_KEY_CONTAINER_GROUP_ORDER]: CONTAINER_GROUP_ORDER_OLDEST_TAB,
    }),
    true
  );
  assert.deepEqual(writes, [
    {
      openOnNewTab: true,
      openOnExternalLink: true,
      autoOpenSingleMatch: true,
      containerGroupOrder: CONTAINER_GROUP_ORDER_OLDEST_TAB,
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
