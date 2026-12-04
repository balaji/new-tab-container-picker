import assert from "node:assert/strict";
import test from "node:test";
import { createSettingsState } from "../src/background/settings-state.js";

function createMockBrowserForSettings(localData = {}) {
  return {
    api: {
      storage: {
        local: {
          async get(keys) {
            const out = {};
            for (const k of keys) {
              if (k in localData) out[k] = localData[k];
            }
            return out;
          },
        },
      },
    },
  };
}

test("init loads openOnNewTab, openOnExternalLink, autoOpenSingleMatch, and groupTabsByContainer from storage.local", async () => {
  const defaultMock = createMockBrowserForSettings();
  const defaultState = createSettingsState(defaultMock.api);
  await defaultState.init();
  assert.equal(defaultState.isNewTabModeEnabled(), false);
  assert.equal(defaultState.isExternalLinkModeEnabled(), false);
  assert.equal(defaultState.isGroupByContainerEnabled(), false);
  assert.equal(defaultState.getContainerGroupOrder(), "container-order");
  assert.deepEqual(defaultState.getSettings(), {
    openOnNewTab: false,
    openOnExternalLink: false,
    focusExistingTabOnExternalLink: false,
    autoOpenSingleMatch: false,
    extensionEnabled: true,
    groupTabsByContainer: false,
    containerGroupOrder: "container-order",
    containerShortcuts: {},
  });

  const enabledMock = createMockBrowserForSettings({
    openOnNewTab: true,
    openOnExternalLink: true,
    autoOpenSingleMatch: true,
    extensionEnabled: true,
    groupTabsByContainer: true,
    containerGroupOrder: "oldest-tab",
  });
  const enabledState = createSettingsState(enabledMock.api);
  await enabledState.init();
  assert.equal(enabledState.isNewTabModeEnabled(), true);
  assert.equal(enabledState.isExternalLinkModeEnabled(), true);
  assert.equal(enabledState.isGroupByContainerEnabled(), true);
  assert.equal(enabledState.getContainerGroupOrder(), "oldest-tab");
  assert.deepEqual(enabledState.getSettings(), {
    openOnNewTab: true,
    openOnExternalLink: true,
    focusExistingTabOnExternalLink: false,
    autoOpenSingleMatch: true,
    extensionEnabled: true,
    groupTabsByContainer: true,
    containerGroupOrder: "oldest-tab",
    containerShortcuts: {},
  });
});

test("handleStorageChanged guards non-local areas and normalizes invalid values", async () => {
  const mock = createMockBrowserForSettings({
    openOnNewTab: true,
    openOnExternalLink: false,
    autoOpenSingleMatch: false,
    extensionEnabled: true,
    groupTabsByContainer: false,
    containerGroupOrder: "container-order",
  });
  const state = createSettingsState(mock.api);
  await state.init();
  assert.equal(state.isNewTabModeEnabled(), true);
  assert.equal(state.isExternalLinkModeEnabled(), false);
  assert.equal(state.isGroupByContainerEnabled(), false);

  state.handleStorageChanged({ openOnNewTab: { newValue: false } }, "sync");
  assert.equal(state.isNewTabModeEnabled(), true);

  state.handleStorageChanged(null, "local");
  assert.equal(state.isNewTabModeEnabled(), true);

  state.handleStorageChanged(
    {
      openOnNewTab: { newValue: false },
      openOnExternalLink: { newValue: true },
      autoOpenSingleMatch: { newValue: true },
      groupTabsByContainer: { newValue: true },
      containerGroupOrder: { newValue: "oldest-tab" },
    },
    "local"
  );
  assert.deepEqual(state.getSettings(), {
    openOnNewTab: false,
    openOnExternalLink: true,
    focusExistingTabOnExternalLink: false,
    autoOpenSingleMatch: true,
    extensionEnabled: true,
    groupTabsByContainer: true,
    containerGroupOrder: "oldest-tab",
    containerShortcuts: {},
  });
  assert.equal(state.isNewTabModeEnabled(), false);
  assert.equal(state.isExternalLinkModeEnabled(), true);
  assert.equal(state.isGroupByContainerEnabled(), true);
  assert.equal(state.getContainerGroupOrder(), "oldest-tab");

  state.handleStorageChanged(
    {
      openOnNewTab: { newValue: "not-a-bool" },
      openOnExternalLink: { newValue: "yes" },
      autoOpenSingleMatch: { newValue: 123 },
      groupTabsByContainer: { newValue: "yes" },
      containerGroupOrder: { newValue: "bogus" },
    },
    "local"
  );
  assert.deepEqual(state.getSettings(), {
    openOnNewTab: false,
    openOnExternalLink: false,
    focusExistingTabOnExternalLink: false,
    autoOpenSingleMatch: false,
    extensionEnabled: true,
    groupTabsByContainer: false,
    containerGroupOrder: "container-order",
    containerShortcuts: {},
  });
});

test("extensionEnabled=false suspends interception and grouping modes without losing stored preferences", async () => {
  const mock = createMockBrowserForSettings({
    openOnNewTab: true,
    openOnExternalLink: true,
    groupTabsByContainer: true,
    extensionEnabled: false,
  });
  const state = createSettingsState(mock.api);
  await state.init();
  assert.equal(state.isExtensionEnabled(), false);
  assert.equal(state.isNewTabModeEnabled(), false);
  assert.equal(state.isExternalLinkModeEnabled(), false);
  assert.equal(state.isGroupByContainerEnabled(), false);
  assert.equal(state.getSettings().openOnNewTab, true);
  assert.equal(state.getSettings().groupTabsByContainer, true);

  state.handleStorageChanged({ extensionEnabled: { newValue: true } }, "local");
  assert.equal(state.isNewTabModeEnabled(), true);
  assert.equal(state.isExternalLinkModeEnabled(), true);
  assert.equal(state.isGroupByContainerEnabled(), true);

  state.handleStorageChanged({ extensionEnabled: { newValue: "nope" } }, "local");
  assert.equal(state.isExtensionEnabled(), true);
});
