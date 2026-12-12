import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundController } from "../src/background.js";
import { createMockBrowser } from "./helpers/mock-browser.js";

test("1. Default newTabMode=default leaves about:newtab untouched; newTabMode=picker replaces about:newtab with in-tab picker at same index", async () => {
  const mock = createMockBrowser();
  const controller = createBackgroundController(mock.browser, {
    pendingTimeoutMs: 25,
  });
  await controller.ensureInitialized();

  assert.equal(controller.getNewTabMode(), "default");
  assert.equal(controller.isNewTabModeEnabled(), false);
  await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 0);

  await mock.browser.storage.local.set({ newTabMode: "picker" });
  assert.equal(controller.getNewTabMode(), "picker");
  assert.equal(controller.isNewTabModeEnabled(), true);

  const placeholder = await mock.simulateNewTab({ url: "about:newtab", index: 1 });
  assert.equal(mock.createdTabsLog.length, 1);
  assert.deepEqual(mock.createdTabsLog[0].props, {
    windowId: 10,
    index: 1,
    url: "moz-extension://test-uuid/src/picker/picker.html?mode=tab",
    active: true,
  });
  assert.equal(mock.tabsMap.has(placeholder.id), false);
  const pickerTabId = mock.createdTabsLog[0].tab.id;
  assert.equal(mock.tabsMap.has(pickerTabId), true);

  controller.destroy();
});

test("2. about:blank transitions to about:newtab trigger picker, while external links and Customize Toolbar are never hijacked", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnNewTab: true },
  });
  const controller = createBackgroundController(mock.browser, {
    pendingTimeoutMs: 40,
  });
  await controller.ensureInitialized();

  // Fast external link: about:blank -> https://example.com
  const fastExternalTab = await mock.simulateNewTab({ url: "about:blank" });
  assert.equal(mock.createdTabsLog.length, 0);
  await mock.simulateTabUpdate(fastExternalTab.id, { url: "https://example.com" });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.tabsMap.has(fastExternalTab.id), true);

  // Slow external app link: stays about:blank past pendingTimeoutMs before redirecting/committing
  const slowExternalTab = await mock.simulateNewTab({
    url: "about:blank",
    status: "loading",
  });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.tabsMap.has(slowExternalTab.id), true);
  await mock.simulateTabUpdate(slowExternalTab.id, {
    url: "https://docs.example.com/landing",
    status: "complete",
  });
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.tabsMap.has(slowExternalTab.id), true);

  // External link with pendingUrl already set alongside about:blank
  const pendingUrlTab = await mock.simulateNewTab({
    url: "about:blank",
    pendingUrl: "https://external.example.org",
  });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.tabsMap.has(pendingUrlTab.id), true);

  // Firefox "Customize Toolbar" tab: remains about:blank and fires status=complete
  const customizeTab = await mock.simulateNewTab({
    url: "about:blank",
    title: "Customize Firefox",
  });
  await mock.simulateTabUpdate(customizeTab.id, { status: "complete" });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.tabsMap.has(customizeTab.id), true);

  // Real Cmd+T new tab: about:blank (even after initial complete) -> about:newtab
  const blankToNewTab = await mock.simulateNewTab({ url: "about:blank" });
  await mock.simulateTabUpdate(blankToNewTab.id, { status: "complete" });
  assert.equal(mock.createdTabsLog.length, 0);
  await mock.simulateTabUpdate(blankToNewTab.id, { url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 1);
  assert.equal(
    mock.createdTabsLog[0].props.url,
    "moz-extension://test-uuid/src/picker/picker.html?mode=tab"
  );
  assert.equal(mock.tabsMap.has(blankToNewTab.id), false);

  controller.destroy();
});

test("3. Closing an in-tab picker tab purges it from sessions.recentlyClosed and keeps closed user tab at index 0", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnNewTab: true },
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  await mock.simulateClosedUserTab("https://example.com");
  assert.equal(mock.recentlyClosed.length, 1);
  assert.equal(mock.recentlyClosed[0].tab.url, "https://example.com");

  await mock.simulateNewTab({ url: "about:newtab" });
  const pickerTabId = mock.createdTabsLog[0].tab.id;

  await mock.browser.tabs.remove(pickerTabId);

  assert.equal(mock.forgottenTabsLog.length, 1);
  assert.equal(mock.recentlyClosed.length, 1);
  assert.equal(mock.recentlyClosed[0].tab.url, "https://example.com");

  controller.destroy();
});

test("4. Tabs created with openerTabId (Default/Escape replacement) are ignored and never re-trigger picker", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnNewTab: true },
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  await mock.simulateNewTab({ url: "about:newtab" });
  const pickerTabId = mock.createdTabsLog[0].tab.id;

  const defaultTab = await mock.browser.tabs.create({
    windowId: 10,
    index: 1,
    active: true,
    openerTabId: pickerTabId,
  });
  await mock.browser.tabs.remove(pickerTabId);

  assert.equal(mock.createdTabsLog.length, 2);
  assert.equal(mock.tabsMap.has(defaultTab.id), true);
  assert.equal(mock.tabsMap.has(pickerTabId), false);

  controller.destroy();
});

test("4b. Toolbar popup choosing Default announces its own new tab, which is not replaced by the in-tab picker", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnNewTab: true },
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  const response = await mock.browser.runtime.sendMessage({
    type: "expect-own-new-tab",
  });
  assert.deepEqual(response, { ok: true });

  const ownTab = await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.tabsMap.has(ownTab.id), true);

  // The expectation is consumed once; a later user Cmd+T is still intercepted.
  await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 1);

  controller.destroy();
});

test("5. Containers disabled/empty, single-tab windows, incognito, pinned, and container tabs never trigger picker", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnNewTab: true },
    containersMode: "disabled-throw",
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 0);

  mock.setContainersMode("empty");
  await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 0);

  mock.setContainersMode("enabled");
  await mock.simulateNewTab({ url: "about:newtab", incognito: true });
  await mock.simulateNewTab({ url: "about:newtab", pinned: true });
  await mock.simulateNewTab({
    url: "about:newtab",
    cookieStoreId: "firefox-container-1",
  });
  assert.equal(mock.createdTabsLog.length, 0);

  mock.windowsMap.set(20, { id: 20, type: "normal", focused: true });
  await mock.simulateNewTab({ windowId: 20, url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 0);

  controller.destroy();
});

test("6. Turning newTabMode back to default stops new-tab interception immediately", async () => {
  const mock = createMockBrowser({
    localStorage: { newTabMode: "picker" },
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  assert.equal(controller.isNewTabModeEnabled(), true);
  await mock.browser.storage.local.set({ newTabMode: "default" });
  assert.equal(controller.getNewTabMode(), "default");
  assert.equal(controller.isNewTabModeEnabled(), false);

  await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 0);

  controller.destroy();
});

test("6b. Global on/off switch suspends interception, keeps preferences, and shows an OFF badge", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnNewTab: true, extensionEnabled: false },
  });
  const badgeLog = [];
  mock.browser.action = {
    async setBadgeText(details) {
      badgeLog.push(details.text);
    },
    async setBadgeBackgroundColor() {},
  };
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  assert.equal(controller.isExtensionEnabled(), false);
  assert.equal(controller.isNewTabModeEnabled(), false);
  assert.equal(badgeLog.at(-1), "OFF");
  await mock.simulateNewTab({ url: "about:newtab" });
  assert.equal(mock.createdTabsLog.length, 0);

  await mock.browser.storage.local.set({ extensionEnabled: true });
  assert.equal(controller.isExtensionEnabled(), true);
  assert.equal(controller.isNewTabModeEnabled(), true);
  assert.equal(controller.getSettings().newTabMode, "picker");
  assert.equal(badgeLog.at(-1), "");

  await mock.simulateNewTab({ url: "about:newtab", index: 1 });
  assert.equal(mock.createdTabsLog.length, 1);

  controller.destroy();
});
