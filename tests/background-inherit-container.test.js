import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundController } from "../src/background.js";
import { ACTIVE_TABS_SESSION_KEY } from "../src/background/active-tab-tracker.js";
import { createMockBrowser } from "./helpers/mock-browser.js";
import { attachTabGroupsToMock } from "./helpers/mock-tab-groups.js";

test("inherit-current opens new tab in active container at same index without url, and leaves Default untouched", async () => {
  const mock = createMockBrowser({
    localStorage: { newTabMode: "inherit-current" },
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://mozilla.org",
        cookieStoreId: "firefox-default",
        active: false,
        incognito: false,
        pinned: false,
      },
      {
        id: 2,
        windowId: 10,
        index: 1,
        url: "https://work.example",
        cookieStoreId: "firefox-container-2",
        active: true,
        incognito: false,
        pinned: false,
      },
    ],
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  assert.equal(controller.getNewTabMode(), "inherit-current");

  // Cmd+T while viewing Work container tab -> replaces placeholder with Work container tab
  const placeholder = await mock.simulateNewTab({ url: "about:newtab", index: 2 });
  assert.equal(mock.createdTabsLog.length, 1);
  assert.deepEqual(mock.createdTabsLog[0].props, {
    windowId: 10,
    index: 2,
    cookieStoreId: "firefox-container-2",
    active: true,
  });
  assert.equal("url" in mock.createdTabsLog[0].props, false);
  assert.equal(mock.tabsMap.has(placeholder.id), false);
  const inheritedTabId = mock.createdTabsLog[0].tab.id;
  assert.equal(mock.tabsMap.get(inheritedTabId).cookieStoreId, "firefox-container-2");

  // Switch to Default tab -> Cmd+T stays a normal Default tab with zero replacement
  await mock.simulateTabActivated(1);
  const defaultNewTab = await mock.simulateNewTab({ url: "about:newtab", index: 3 });
  assert.equal(mock.createdTabsLog.length, 1);
  assert.equal(mock.tabsMap.has(defaultNewTab.id), true);
  assert.equal(mock.tabsMap.get(defaultNewTab.id).cookieStoreId, "firefox-default");

  // Cmd+T while already on Default about:newtab -> still stays Default
  const secondDefaultTab = await mock.simulateNewTab({ url: "about:newtab", index: 4 });
  assert.equal(mock.createdTabsLog.length, 1);
  assert.equal(mock.tabsMap.has(secondDefaultTab.id), true);

  controller.destroy();
});

test("inherit-current inherits from pinned container tab as an unpinned tab", async () => {
  const mock = createMockBrowser({
    localStorage: { newTabMode: "inherit-current" },
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://mail.work.example",
        cookieStoreId: "firefox-container-2",
        active: true,
        incognito: false,
        pinned: true,
      },
    ],
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  const placeholder = await mock.simulateNewTab({ url: "about:newtab", index: 1 });
  assert.equal(mock.createdTabsLog.length, 1);
  assert.equal(mock.createdTabsLog[0].props.cookieStoreId, "firefox-container-2");
  assert.equal(mock.createdTabsLog[0].tab.pinned, false);
  assert.equal(mock.tabsMap.has(placeholder.id), false);

  controller.destroy();
});

test("inherit-current handles about:blank -> about:newtab transitions and ignores external links", async () => {
  const mock = createMockBrowser({
    localStorage: { newTabMode: "inherit-current" },
    pendingTimeoutMs: 30,
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://personal.example",
        cookieStoreId: "firefox-container-1",
        active: true,
        incognito: false,
        pinned: false,
      },
    ],
  });
  const controller = createBackgroundController(mock.browser, {
    pendingTimeoutMs: 30,
  });
  await controller.ensureInitialized();

  // External link stays about:blank -> https://example.com -> never hijacked
  const externalTab = await mock.simulateNewTab({ url: "about:blank", index: 1 });
  await mock.simulateTabUpdate(externalTab.id, { url: "https://example.com" });
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.tabsMap.has(externalTab.id), true);

  // Switch back to Personal tab, open about:blank -> about:newtab -> inherits Personal
  await mock.simulateTabActivated(1);
  const blankNewTab = await mock.simulateNewTab({ url: "about:blank", index: 2 });
  assert.equal(mock.createdTabsLog.length, 0);
  await mock.simulateTabUpdate(blankNewTab.id, { url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 1);
  assert.equal(mock.createdTabsLog[0].props.cookieStoreId, "firefox-container-1");
  assert.equal(mock.tabsMap.has(blankNewTab.id), false);

  controller.destroy();
});

test("inherit-current handles rapid consecutive Cmd+T presses and Cmd+Shift+U popup choices", async () => {
  const mock = createMockBrowser({
    localStorage: { newTabMode: "inherit-current" },
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://work.example",
        cookieStoreId: "firefox-container-2",
        active: true,
        incognito: false,
        pinned: false,
      },
    ],
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  // Rapid consecutive Cmd+T without awaiting between them
  const [p1, p2] = await Promise.all([
    mock.simulateNewTab({ url: "about:newtab", index: 1 }),
    mock.simulateNewTab({ url: "about:newtab", index: 2 }),
  ]);
  assert.equal(mock.createdTabsLog.length, 2);
  assert.equal(mock.createdTabsLog[0].props.cookieStoreId, "firefox-container-2");
  assert.equal(mock.createdTabsLog[1].props.cookieStoreId, "firefox-container-2");
  assert.equal(mock.tabsMap.has(p1.id), false);
  assert.equal(mock.tabsMap.has(p2.id), false);

  // User opens Cmd+Shift+U popup and picks Default (expect-own-new-tab)
  await mock.browser.runtime.sendMessage({ type: "expect-own-new-tab" });
  const popupDefault = await mock.browser.tabs.create({
    windowId: 10,
    cookieStoreId: "firefox-default",
    active: true,
  });
  assert.equal(mock.tabsMap.get(popupDefault.id).cookieStoreId, "firefox-default");

  // Subsequent Cmd+T after choosing Default inherits Default (not Work)
  const afterDefault = await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.tabsMap.has(afterDefault.id), true);
  assert.equal(mock.tabsMap.get(afterDefault.id).cookieStoreId, "firefox-default");

  // User opens Cmd+Shift+U popup and picks Personal -> subsequent Cmd+T inherits Personal
  await mock.browser.tabs.create({
    windowId: 10,
    cookieStoreId: "firefox-container-1",
    active: true,
  });
  const afterPersonal = await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.tabsMap.has(afterPersonal.id), false);
  assert.equal(mock.createdTabsLog.at(-1).props.cookieStoreId, "firefox-container-1");

  controller.destroy();
});

test("inherit-current tracks windows independently and coexists with groupTabsByContainer", async () => {
  const mock = createMockBrowser({
    localStorage: { newTabMode: "inherit-current", groupTabsByContainer: true },
    windows: [
      { id: 10, type: "normal", focused: true },
      { id: 20, type: "normal", focused: false },
    ],
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://work.example",
        cookieStoreId: "firefox-container-2",
        active: true,
        incognito: false,
        pinned: false,
      },
      {
        id: 2,
        windowId: 20,
        index: 0,
        url: "https://personal.example",
        cookieStoreId: "firefox-container-1",
        active: true,
        incognito: false,
        pinned: false,
      },
    ],
  });
  const { groupsMap } = attachTabGroupsToMock(mock);
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  // Cmd+T in window 10 -> inherits Work & joins Work tab group
  await mock.simulateNewTab({ windowId: 10, url: "about:newtab", index: 1 });
  await new Promise((r) => setTimeout(r, 15));
  const win10Inherited = mock.createdTabsLog[0].tab;
  assert.equal(win10Inherited.cookieStoreId, "firefox-container-2");
  const workGroupId = mock.tabsMap.get(1).groupId;
  assert.equal(mock.tabsMap.get(win10Inherited.id).groupId, workGroupId);
  assert.equal(groupsMap.get(workGroupId).title, "⊞ Work");

  // Cmd+T in window 20 -> inherits Personal & joins Personal tab group
  await mock.simulateNewTab({ windowId: 20, url: "about:newtab", index: 1 });
  await new Promise((r) => setTimeout(r, 15));
  const win20Inherited = mock.createdTabsLog[1].tab;
  assert.equal(win20Inherited.cookieStoreId, "firefox-container-1");
  const personalGroupId = mock.tabsMap.get(2).groupId;
  assert.equal(mock.tabsMap.get(win20Inherited.id).groupId, personalGroupId);
  assert.equal(groupsMap.get(personalGroupId).title, "⊞ Personal");

  controller.destroy();
});

test("inherit-current skips deleted containers, private/single-tab windows, explicit container tabs, and respects global pause", async () => {
  const mock = createMockBrowser({
    localStorage: { newTabMode: "inherit-current", extensionEnabled: false },
    sessionStorage: {
      [ACTIVE_TABS_SESSION_KEY]: {
        10: {
          active: { tabId: 1, cookieStoreId: "firefox-container-deleted" },
          previous: null,
        },
      },
    },
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://deleted.example",
        cookieStoreId: "firefox-container-deleted",
        active: true,
        incognito: false,
        pinned: false,
      },
    ],
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  // Paused -> leaves tab untouched
  await mock.simulateNewTab({ url: "about:newtab", index: 1 });
  assert.equal(mock.createdTabsLog.length, 0);

  // Enable globally, but active container does not exist in contextualIdentities -> safe no-op
  await mock.browser.storage.local.set({ extensionEnabled: true });
  await mock.simulateTabActivated(1);
  await mock.simulateNewTab({ url: "about:newtab", index: 2 });
  assert.equal(mock.createdTabsLog.length, 0);

  // Switch to valid Work tab
  const workTab = await mock.browser.tabs.create({
    windowId: 10,
    cookieStoreId: "firefox-container-2",
    active: true,
  });
  mock.createdTabsLog.length = 0;

  // Single-tab normal window (Cmd+N) -> untouched
  mock.windowsMap.set(20, { id: 20, type: "normal", focused: true });
  await mock.simulateNewTab({ windowId: 20, url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 0);

  // Private window -> untouched
  mock.windowsMap.set(30, { id: 30, type: "normal", incognito: true });
  await mock.simulateNewTab({
    windowId: 30,
    url: "about:newtab",
    incognito: true,
  });
  assert.equal(mock.createdTabsLog.length, 0);

  // Explicit container tab (long-press "+") -> untouched
  await mock.simulateTabActivated(workTab.id);
  const explicitTab = await mock.simulateNewTab({
    windowId: 10,
    url: "about:newtab",
    cookieStoreId: "firefox-container-1",
  });
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.tabsMap.get(explicitTab.id).cookieStoreId, "firefox-container-1");

  controller.destroy();
});
