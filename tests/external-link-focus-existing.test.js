import assert from "node:assert/strict";
import test from "node:test";
import { createExistingTabMatcher } from "../src/background/existing-tab-matcher.js";
import { createRedirectTracker } from "../src/background/redirect-tracker.js";
import { createBackgroundController } from "../src/background.js";
import {
  EXTERNAL_LINK_OPTIONAL_ORIGINS,
  EXTERNAL_LINK_OPTIONAL_PERMISSIONS,
} from "../src/lib/permissions.js";
import {
  STORAGE_KEY_FOCUS_EXISTING_TAB,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
} from "../src/lib/settings.js";
import { createMockBrowser } from "./helpers/mock-browser.js";

function flushTimers(ms = 20) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("redirectTracker records chains, persists to session storage, and invalidates on navigate or close", async () => {
  const sessionStore = {};
  const browserApi = {
    storage: {
      session: {
        async get(key) {
          return key in sessionStore ? { [key]: sessionStore[key] } : {};
        },
        async set(obj) {
          Object.assign(sessionStore, obj);
        },
        async remove(key) {
          delete sessionStore[key];
        },
      },
    },
  };

  const tracker = createRedirectTracker(browserApi, {
    isEnabled: () => true,
    maxEntries: 3,
  });

  tracker.handleBeforeRedirect({
    tabId: 10,
    type: "main_frame",
    frameId: 0,
    url: "https://t.co/abc#frag",
    redirectUrl: "https://bit.ly/def",
  });
  tracker.handleBeforeRedirect({
    tabId: 10,
    type: "main_frame",
    frameId: 0,
    url: "https://bit.ly/def",
    redirectUrl: "https://example.com/final",
  });

  await tracker.handleTabUpdated(10, { url: "https://example.com/final" });

  assert.deepEqual(await tracker.resolveRedirectTarget("https://t.co/abc#other"), {
    tabId: 10,
    finalUrl: "https://example.com/final",
  });
  assert.deepEqual(await tracker.resolveRedirectTarget("https://bit.ly/def"), {
    tabId: 10,
    finalUrl: "https://example.com/final",
  });

  // Rehydrating a fresh instance (simulating MV3 event page wake-up) recovers entries
  const rehydrated = createRedirectTracker(browserApi, { isEnabled: () => true });
  assert.deepEqual(await rehydrated.resolveRedirectTarget("https://t.co/abc"), {
    tabId: 10,
    finalUrl: "https://example.com/final",
  });

  // Navigating away invalidates all pre-redirect entries for tab 10
  await rehydrated.handleTabUpdated(10, { url: "https://other.com/" });
  assert.equal(await rehydrated.resolveRedirectTarget("https://t.co/abc"), null);
  assert.equal(await rehydrated.resolveRedirectTarget("https://bit.ly/def"), null);

  // Removing a tab also clears its entries
  await rehydrated.handleBeforeRedirect({
    tabId: 11,
    type: "main_frame",
    url: "https://short.link/1",
    redirectUrl: "https://example.org/doc",
  });
  await rehydrated.handleTabUpdated(11, { url: "https://example.org/doc" });
  assert.ok(await rehydrated.resolveRedirectTarget("https://short.link/1"));
  await rehydrated.handleTabRemoved(11);
  assert.equal(await rehydrated.resolveRedirectTarget("https://short.link/1"), null);
});

test("existingTabMatcher picks most recently accessed normal tab, ignores incognito/popups, and verifies stale redirects", async () => {
  const { browser, tabsMap, windowsMap } = createMockBrowser({
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://example.com/docs#old",
        cookieStoreId: "firefox-container-1",
        active: false,
        incognito: false,
        pinned: true,
        lastAccessed: 100,
      },
      {
        id: 2,
        windowId: 20,
        index: 0,
        url: "https://example.com/docs#section",
        cookieStoreId: "firefox-container-2",
        active: false,
        incognito: false,
        pinned: false,
        lastAccessed: 500,
      },
      {
        id: 3,
        windowId: 30,
        index: 0,
        url: "https://example.com/docs",
        cookieStoreId: "firefox-default",
        active: true,
        incognito: true,
        pinned: false,
        lastAccessed: 999,
      },
      {
        id: 4,
        windowId: 40,
        index: 0,
        url: "https://example.com/docs",
        cookieStoreId: "firefox-default",
        active: true,
        incognito: false,
        pinned: false,
        lastAccessed: 999,
      },
      {
        id: 5,
        windowId: 10,
        index: 1,
        url: "https://changed.example.com/",
        cookieStoreId: "firefox-default",
        active: false,
        incognito: false,
        pinned: false,
        lastAccessed: 200,
      },
    ],
    windows: [
      { id: 10, type: "normal", focused: true, incognito: false },
      { id: 20, type: "normal", focused: false, incognito: false },
      { id: 30, type: "normal", focused: false, incognito: true },
      { id: 40, type: "popup", focused: false, incognito: false },
    ],
  });

  let invalidatedUrl = null;
  const matcher = createExistingTabMatcher({
    browserApi: browser,
    redirectTracker: {
      async resolveRedirectTarget(url) {
        if (url === "https://t.co/stale") {
          return { tabId: 5, finalUrl: "https://original.example.com/" };
        }
        return null;
      },
      async invalidateSource(url) {
        invalidatedUrl = url;
      },
    },
  });

  const match = await matcher.findMatchingTab({
    excludeTabId: 99,
    targetUrl: "https://example.com/docs#new-hash",
    sourceWindowId: 10,
  });
  assert.equal(match?.tab.id, 2);
  assert.equal(match?.isDirectMatch, true);

  await matcher.focusMatchedTab({
    matchedTab: match.tab,
    isDirectMatch: match.isDirectMatch,
    incomingUrl: "https://example.com/docs#new-hash",
  });
  assert.equal(tabsMap.get(2).active, true);
  assert.equal(tabsMap.get(2).url, "https://example.com/docs#new-hash");
  assert.equal(windowsMap.get(20).focused, true);

  // Stale redirect where tab 5 navigated away is rejected and invalidated
  const staleMatch = await matcher.findMatchingTab({
    excludeTabId: 99,
    targetUrl: "https://t.co/stale",
    sourceWindowId: 10,
  });
  assert.equal(staleMatch, null);
  assert.equal(invalidatedUrl, "https://t.co/stale");
});

test("background external-link flow focuses existing tab when enabled, updates fragment, and cleans placeholder tab", async () => {
  const mock = createMockBrowser({
    localStorage: {
      [STORAGE_KEY_OPEN_ON_EXTERNAL_LINK]: true,
      [STORAGE_KEY_FOCUS_EXISTING_TAB]: true,
    },
    permissions: ["tabs", "sessions", ...EXTERNAL_LINK_OPTIONAL_PERMISSIONS],
    origins: [...EXTERNAL_LINK_OPTIONAL_ORIGINS],
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://docs.example.com/guide#install",
        cookieStoreId: "firefox-container-1",
        active: false,
        incognito: false,
        pinned: false,
        lastAccessed: 200,
      },
      {
        id: 2,
        windowId: 10,
        index: 1,
        url: "https://mozilla.org/",
        cookieStoreId: "firefox-default",
        active: true,
        incognito: false,
        pinned: false,
        lastAccessed: 300,
      },
    ],
    windows: [{ id: 10, type: "normal", focused: true, incognito: false }],
  });

  const bg = createBackgroundController(mock.browser);
  await bg.ensureInitialized();

  // Simulate an external link opening a new placeholder tab 100
  const placeholder = await mock.simulateNewTab({
    url: "about:blank",
    cookieStoreId: "firefox-default",
  });
  const [reqResult] = await mock.simulateBeforeRequest({
    tabId: placeholder.id,
    type: "main_frame",
    frameId: 0,
    method: "GET",
    url: "https://docs.example.com/guide#api",
  });
  assert.deepEqual(reqResult, { cancel: true });

  await flushTimers();

  // Existing tab 1 should be focused and updated to #api; placeholder tab removed and purged
  assert.equal(mock.tabsMap.get(1).active, true);
  assert.equal(mock.tabsMap.get(1).url, "https://docs.example.com/guide#api");
  assert.equal(mock.tabsMap.has(placeholder.id), false);
  assert.ok(mock.removedTabsLog.includes(placeholder.id));
  assert.equal(
    mock.createdTabsLog.some((entry) => entry.tab.url.includes("picker.html")),
    false
  );
  assert.equal(
    mock.recentlyClosed.some((entry) =>
      entry.tab?.url?.includes("docs.example.com/guide")
    ),
    false
  );

  // Redirected external link: once tab 2 redirects t.co/xyz -> https://target.example.com/,
  // a later external click on t.co/xyz focuses tab 2.
  mock.simulateBeforeRedirect({
    tabId: 2,
    type: "main_frame",
    frameId: 0,
    url: "https://t.co/xyz",
    redirectUrl: "https://target.example.com/",
  });
  await mock.simulateTabUpdate(2, { url: "https://target.example.com/" });

  const placeholder2 = await mock.simulateNewTab({ url: "about:blank" });
  const [redirectResult] = await mock.simulateBeforeRequest({
    tabId: placeholder2.id,
    type: "main_frame",
    frameId: 0,
    method: "GET",
    url: "https://t.co/xyz",
  });
  assert.deepEqual(redirectResult, { cancel: true });

  await flushTimers();
  assert.equal(mock.tabsMap.get(2).active, true);
  assert.equal(mock.tabsMap.has(placeholder2.id), false);

  bg.destroy();
});
