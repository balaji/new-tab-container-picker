import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundController } from "../src/background.js";
import { createMockBrowser } from "./helpers/mock-browser.js";

test("14. Cmd+Shift+T on closed container or Default tabs restores them directly without triggering the external-link picker or looping", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnNewTab: true, openOnExternalLink: true },
    permissions: ["tabs", "sessions", "webRequest", "webRequestBlocking"],
    origins: ["http://*/*", "https://*/*"],
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  // Open a tab in Social container (firefox-container-2), settle on about:newtab, visit reddit.com, then close it
  const socialTab = await mock.browser.tabs.create({
    windowId: 10,
    cookieStoreId: "firefox-container-2",
    url: "about:blank",
    active: true,
  });
  await mock.simulateTabUpdate(socialTab.id, { url: "about:newtab" });
  const typedUrl = "https://www.reddit.com/";
  const navRes = await mock.simulateBeforeRequest({
    tabId: socialTab.id,
    type: "main_frame",
    frameId: 0,
    method: "GET",
    url: typedUrl,
    cookieStoreId: "firefox-container-2",
  });
  assert.deepEqual(navRes, [{}]);
  await mock.simulateTabUpdate(socialTab.id, {
    url: typedUrl,
    status: "complete",
  });

  // Close the container tab
  await mock.browser.tabs.remove(socialTab.id);
  assert.equal(mock.recentlyClosed.length, 1);

  const createdBefore = mock.createdTabsLog.length;
  const updatedBefore = mock.updatedTabsLog.length;

  // Cmd+Shift+T (even when onBeforeRequest races ahead of sessions.onChanged)
  const restored = await mock.simulateUndoCloseTab({
    emitSessionsChangedBeforeRequest: false,
  });
  assert.ok(restored);
  assert.deepEqual(restored.responses, [{}]);
  await new Promise((r) => setTimeout(r, 10));

  // No picker tab was opened, restored tab was NOT removed, and recentlyClosed is now empty (no infinite loop!)
  assert.equal(mock.createdTabsLog.length, createdBefore);
  assert.equal(mock.updatedTabsLog.length, updatedBefore);
  assert.equal(mock.tabsMap.has(restored.tab.id), true);
  assert.equal(mock.recentlyClosed.length, 0);

  // Second Cmd+Shift+T has nothing left to restore
  assert.equal(await mock.simulateUndoCloseTab(), null);

  // Closing and restoring a Default tab also works without hijacking
  const defaultTab = await mock.simulateNewTab({
    url: "about:blank",
    cookieStoreId: "firefox-default",
    openerTabId: 1,
  });
  await mock.simulateTabUpdate(defaultTab.id, {
    url: "https://news.ycombinator.com/",
    status: "complete",
  });
  await mock.browser.tabs.remove(defaultTab.id);

  const restoredDefault = await mock.simulateUndoCloseTab();
  assert.deepEqual(restoredDefault.responses, [{}]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mock.updatedTabsLog.length, updatedBefore);
  assert.equal(mock.recentlyClosed.length, 0);

  controller.destroy();
});

test("15. Cmd+Shift+T for a tab closed before extension startup and Cmd+Shift+N closed windows are never hijacked", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnExternalLink: true },
    permissions: ["tabs", "sessions", "webRequest", "webRequestBlocking"],
    origins: ["http://*/*", "https://*/*"],
    recentlyClosed: [
      {
        tab: {
          windowId: 10,
          sessionId: "pre-existing-closed-tab",
          url: "https://preexisting.example.com/article",
          cookieStoreId: "firefox-container-2",
        },
      },
    ],
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  // Tab closed before startup has no ntcp_seen tab value, but snapshot diff catches Cmd+Shift+T
  const restoredPreExisting = await mock.simulateUndoCloseTab({
    emitSessionsChangedBeforeRequest: false,
  });
  assert.deepEqual(restoredPreExisting.responses, [{}]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mock.createdTabsLog.length, 0);
  assert.equal(mock.recentlyClosed.length, 0);

  // Close a second window with two tabs and restore it via Cmd+Shift+N
  mock.windowsMap.set(20, { id: 20, type: "normal", focused: false });
  const wTab1 = await mock.simulateNewTab({
    windowId: 20,
    url: "about:blank",
    openerTabId: 1,
    cookieStoreId: "firefox-container-1",
  });
  await mock.simulateTabUpdate(wTab1.id, {
    url: "https://win-a.example.com/",
    status: "complete",
  });
  const wTab2 = await mock.simulateNewTab({
    windowId: 20,
    url: "about:blank",
    openerTabId: 1,
    cookieStoreId: "firefox-default",
  });
  await mock.simulateTabUpdate(wTab2.id, {
    url: "https://win-b.example.com/",
    status: "complete",
  });
  await mock.browser.windows.remove(20);

  const restoredWindowTabs = await mock.simulateUndoCloseWindow();
  assert.equal(restoredWindowTabs.length, 2);
  assert.deepEqual(restoredWindowTabs[0].responses, [{}]);
  assert.deepEqual(restoredWindowTabs[1].responses, [{}]);

  controller.destroy();
});

test("16. External link for the same URL as a recently closed tab is still intercepted, and cancelled container placeholder tabs are purged from Recently Closed Tabs", async () => {
  const mock = createMockBrowser({
    localStorage: { openOnExternalLink: true },
    permissions: ["tabs", "sessions", "webRequest", "webRequestBlocking"],
    origins: ["http://*/*", "https://*/*"],
  });
  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  const targetUrl = "https://github.com/org/repo/pull/99";

  // User had targetUrl open in container 2, then closed it (WITHOUT pressing Cmd+Shift+T)
  const closedUserTab = await mock.browser.tabs.create({
    windowId: 10,
    cookieStoreId: "firefox-container-2",
    url: "about:blank",
  });
  await mock.simulateTabUpdate(closedUserTab.id, { url: "about:newtab" });
  await mock.simulateTabUpdate(closedUserTab.id, {
    url: targetUrl,
    status: "complete",
  });
  await mock.browser.tabs.remove(closedUserTab.id);
  assert.equal(mock.recentlyClosed.length, 1);

  // Now Slack opens the EXACT SAME URL in a brand-new container-inherited tab -> MUST still show picker!
  const slackTab = await mock.simulateNewTab({
    url: targetUrl,
    cookieStoreId: "firefox-container-2",
    index: 2,
  });
  const slackRes = await mock.simulateBeforeRequest({
    tabId: slackTab.id,
    type: "main_frame",
    frameId: 0,
    method: "GET",
    url: targetUrl,
    cookieStoreId: "firefox-container-2",
  });
  assert.deepEqual(slackRes, [{ cancel: true }]);

  await new Promise((r) => setTimeout(r, 15));
  // Cancelled container placeholder tab was removed AND forgotten from Recently Closed Tabs,
  // leaving only the user's originally closed tab (no duplicate closed entry!)
  assert.equal(mock.tabsMap.has(slackTab.id), false);
  assert.equal(mock.recentlyClosed.length, 1);
  assert.equal(mock.recentlyClosed[0].tab.url, targetUrl);
  assert.equal(mock.forgottenTabsLog.length, 1);

  controller.destroy();
});
