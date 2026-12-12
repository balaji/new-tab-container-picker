import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundController } from "../src/background.js";
import { createMockBrowser } from "./helpers/mock-browser.js";
import { attachTabGroupsToMock } from "./helpers/mock-tab-groups.js";

test("7. Optional permissions lifecycle handles startup without tabs without deadlocking, dynamic sessions grant, and tabs revocation without touching shortcut", async () => {
  const startupMock = createMockBrowser({
    localStorage: { openOnNewTab: true },
    shortcut: "Ctrl+Shift+Y",
    permissions: [],
    omitSessions: true,
  });
  const startupCtrl = createBackgroundController(startupMock.browser);
  await startupCtrl.ensureInitialized();

  assert.equal(startupCtrl.getNewTabMode(), "default");
  assert.equal(startupCtrl.isNewTabModeEnabled(), false);
  assert.equal(startupMock.localStore.newTabMode, "default");
  assert.equal(startupMock.commandsUpdateLog.length, 0);
  assert.equal(startupMock.getCommandShortcut(), "Ctrl+Shift+Y");

  startupMock.recentlyClosed.unshift({
    tab: {
      windowId: 10,
      sessionId: "stale-picker-tab",
      url: "moz-extension://test-uuid/src/picker/picker.html?mode=tab",
    },
  });
  await startupMock.grantPermissions(["tabs", "sessions"]);
  assert.deepEqual(startupMock.forgottenTabsLog, [
    { windowId: 10, sessionId: "stale-picker-tab" },
  ]);
  startupCtrl.destroy();

  const revokeMock = createMockBrowser({
    localStorage: { newTabMode: "picker" },
    shortcut: "Ctrl+Shift+Y",
    permissions: ["tabs", "sessions"],
  });
  const revokeCtrl = createBackgroundController(revokeMock.browser);
  await revokeCtrl.ensureInitialized();

  await revokeMock.revokePermissions(["tabs"]);
  assert.equal(revokeCtrl.getNewTabMode(), "default");
  assert.equal(revokeCtrl.isNewTabModeEnabled(), false);
  assert.equal(revokeMock.localStore.newTabMode, "default");
  assert.equal(revokeMock.commandsUpdateLog.length, 0);
  assert.equal(revokeMock.getCommandShortcut(), "Ctrl+Shift+Y");

  revokeCtrl.destroy();

  const inheritRevokeMock = createMockBrowser({
    localStorage: { newTabMode: "inherit-current" },
    permissions: ["tabs"],
  });
  const inheritRevokeCtrl = createBackgroundController(inheritRevokeMock.browser);
  await inheritRevokeCtrl.ensureInitialized();
  assert.equal(inheritRevokeCtrl.getNewTabMode(), "inherit-current");

  await inheritRevokeMock.revokePermissions(["tabs"]);
  assert.equal(inheritRevokeCtrl.getNewTabMode(), "default");
  assert.equal(inheritRevokeMock.localStore.newTabMode, "default");
  inheritRevokeCtrl.destroy();
});

test("8. Initialization sweeps pre-existing closed picker tabs and windows without touching user sessions or deadlocking", async () => {
  const mock = createMockBrowser({
    recentlyClosed: [
      {
        tab: {
          windowId: 10,
          sessionId: "stale-picker-tab",
          url: "moz-extension://test-uuid/src/picker/picker.html?mode=tab",
        },
      },
      {
        window: {
          sessionId: "stale-picker-win",
          tabs: [
            {
              url: "moz-extension://test-uuid/src/picker/picker.html?session=legacy",
            },
          ],
        },
      },
      {
        window: {
          sessionId: "user-win",
          tabs: [{ url: "https://mozilla.org" }],
        },
      },
      {
        tab: {
          windowId: 10,
          sessionId: "user-tab",
          url: "https://example.com",
        },
      },
    ],
  });

  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  assert.deepEqual(mock.forgottenTabsLog, [
    { windowId: 10, sessionId: "stale-picker-tab" },
  ]);
  assert.deepEqual(mock.forgottenWindowsLog, ["stale-picker-win"]);
  assert.equal(mock.recentlyClosed.length, 2);
  assert.equal(mock.recentlyClosed[0].window.sessionId, "user-win");
  assert.equal(mock.recentlyClosed[1].tab.sessionId, "user-tab");

  mock.recentlyClosed.unshift({
    tab: {
      windowId: 10,
      sessionId: "late-picker-tab",
      url: "moz-extension://test-uuid/src/picker/picker.html?mode=tab",
    },
  });
  await mock.browser.sessions.onChanged.emit();
  assert.deepEqual(mock.forgottenTabsLog, [
    { windowId: 10, sessionId: "stale-picker-tab" },
    { windowId: 10, sessionId: "late-picker-tab" },
  ]);
  assert.equal(mock.recentlyClosed.length, 2);

  controller.destroy();
});

test("20. destroy unregisters all browser event listeners cleanly", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnExternalLink: true },
    permissions: ["tabs", "sessions", "webRequest", "webRequestBlocking"],
    origins: ["http://*/*", "https://*/*"],
  });
  attachTabGroupsToMock(mock);

  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  assert.equal(mock.browser.tabs.onCreated.listenerCount(), 1);
  assert.equal(mock.browser.tabs.onActivated.listenerCount(), 1);
  assert.equal(mock.browser.tabs.onUpdated.listenerCount(), 1);
  assert.equal(mock.browser.tabs.onRemoved.listenerCount(), 1);
  assert.equal(mock.browser.tabs.onAttached.listenerCount(), 1);
  assert.equal(mock.browser.tabs.onDetached.listenerCount(), 1);
  assert.equal(mock.browser.tabGroups.onRemoved.listenerCount(), 1);
  assert.equal(mock.browser.windows.onRemoved.listenerCount(), 1);
  assert.equal(mock.browser.sessions.onChanged.listenerCount(), 1);
  assert.equal(mock.browser.permissions.onAdded.listenerCount(), 1);
  assert.equal(mock.browser.permissions.onRemoved.listenerCount(), 1);
  assert.equal(mock.browser.storage.onChanged.listenerCount(), 1);
  assert.equal(mock.browser.runtime.onMessage.listenerCount(), 1);
  assert.equal(mock.browser.runtime.onInstalled.listenerCount(), 1);
  assert.equal(mock.browser.runtime.onStartup.listenerCount(), 1);
  assert.equal(mock.webRequestListeners.size, 1);

  controller.destroy();

  assert.equal(mock.browser.tabs.onCreated.listenerCount(), 0);
  assert.equal(mock.browser.tabs.onActivated.listenerCount(), 0);
  assert.equal(mock.browser.tabs.onUpdated.listenerCount(), 0);
  assert.equal(mock.browser.tabs.onRemoved.listenerCount(), 0);
  assert.equal(mock.browser.tabs.onAttached.listenerCount(), 0);
  assert.equal(mock.browser.tabs.onDetached.listenerCount(), 0);
  assert.equal(mock.browser.tabGroups.onRemoved.listenerCount(), 0);
  assert.equal(mock.browser.windows.onRemoved.listenerCount(), 0);
  assert.equal(mock.browser.sessions.onChanged.listenerCount(), 0);
  assert.equal(mock.browser.permissions.onAdded.listenerCount(), 0);
  assert.equal(mock.browser.permissions.onRemoved.listenerCount(), 0);
  assert.equal(mock.browser.storage.onChanged.listenerCount(), 0);
  assert.equal(mock.browser.runtime.onMessage.listenerCount(), 0);
  assert.equal(mock.browser.runtime.onInstalled.listenerCount(), 0);
  assert.equal(mock.browser.runtime.onStartup.listenerCount(), 0);
  assert.equal(mock.webRequestListeners.size, 0);
});
