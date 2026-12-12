import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_TABS_SESSION_KEY,
  createActiveTabTracker,
} from "../src/background/active-tab-tracker.js";
import { createMockBrowser } from "./helpers/mock-browser.js";

test("init seeds active tabs per window, hydrates storage.session, and preserves fresher live activations", async () => {
  const mock = createMockBrowser({
    windows: [
      { id: 10, type: "normal" },
      { id: 20, type: "normal" },
      { id: 30, type: "normal" },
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
    sessionStorage: {
      [ACTIVE_TABS_SESSION_KEY]: {
        30: {
          active: { tabId: 99, cookieStoreId: "firefox-container-1" },
          previous: null,
        },
      },
    },
  });

  const tracker = createActiveTabTracker(mock.browser, {
    isInheritModeEnabled: () => true,
  });

  // Simulate a live activation arriving in window 10 before init settles
  tracker.handleTabActivated({
    tabId: 50,
    previousTabId: 1,
    windowId: 10,
  });

  await tracker.init();

  // Window 20 was seeded by tabs.query
  const win20Resolution = await tracker.resolveSourceCookieStoreId(
    { id: 200, windowId: 20 },
    { id: 20, tabs: [] }
  );
  assert.equal(win20Resolution, "firefox-container-1");

  // Window 30 was hydrated from storage.session
  const win30Resolution = await tracker.resolveSourceCookieStoreId(
    { id: 300, windowId: 30 },
    { id: 30, tabs: [] }
  );
  assert.equal(win30Resolution, "firefox-container-1");

  // Window 10 kept the fresher live activation (tab 50 -> null fetched or fallback)
  const snapshot = mock.sessionStore[ACTIVE_TABS_SESSION_KEY];
  assert.equal(snapshot["20"].active.tabId, 2);
  assert.equal(snapshot["20"].active.cookieStoreId, "firefox-container-1");

  tracker.destroy();
});

test("handleTabCreated + handleTabActivated chain rapid consecutive Cmd+T tabs and handle clearCapturedSource", async () => {
  const mock = createMockBrowser({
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

  let inheritEnabled = true;
  const ignoredIds = new Set();
  const tracker = createActiveTabTracker(mock.browser, {
    isInheritModeEnabled: () => inheritEnabled,
    isTabIgnored: (id) => ignoredIds.has(id),
  });
  await tracker.init();

  // First Cmd+T placeholder
  const tab101 = {
    id: 101,
    windowId: 10,
    url: "about:newtab",
    cookieStoreId: "firefox-default",
    active: true,
    incognito: false,
    pinned: false,
  };
  tracker.handleTabCreated(tab101);
  tracker.handleTabActivated({ tabId: 101, previousTabId: 1, windowId: 10 });
  assert.equal(
    await tracker.resolveSourceCookieStoreId(tab101, { tabs: [] }),
    "firefox-container-2"
  );

  // Second Cmd+T before tab 101 finishes replacing -> still inherits firefox-container-2
  const tab102 = {
    id: 102,
    windowId: 10,
    url: "about:newtab",
    cookieStoreId: "firefox-default",
    active: true,
    incognito: false,
    pinned: false,
  };
  tracker.handleTabCreated(tab102);
  tracker.handleTabActivated({ tabId: 102, previousTabId: 101, windowId: 10 });
  assert.equal(
    await tracker.resolveSourceCookieStoreId(tab102, { tabs: [] }),
    "firefox-container-2"
  );

  // clearCapturedSource reverts active window entry back to Default (e.g. popup chose Default)
  tracker.clearCapturedSource(102);
  const tab103 = {
    id: 103,
    windowId: 10,
    url: "about:newtab",
    cookieStoreId: "firefox-default",
    active: true,
    incognito: false,
    pinned: false,
  };
  tracker.handleTabCreated(tab103);
  assert.equal(
    await tracker.resolveSourceCookieStoreId(tab103, { tabs: [] }),
    "firefox-default"
  );

  // Non-newtab transition clears captured source
  const tab104 = {
    id: 104,
    windowId: 10,
    url: "about:blank",
    cookieStoreId: "firefox-default",
    active: true,
    incognito: false,
    pinned: false,
  };
  tracker.clearCapturedSource(103);
  tracker.handleTabActivated({ tabId: 1, previousTabId: 103, windowId: 10 });
  tracker.handleTabCreated(tab104);
  tracker.handleTabActivated({ tabId: 104, previousTabId: 1, windowId: 10 });
  tracker.handleTabUpdated(
    104,
    { url: "https://external.example" },
    { ...tab104, url: "https://external.example" }
  );
  assert.equal(
    await tracker.resolveSourceCookieStoreId(tab104, { tabs: [] }),
    "firefox-container-2"
  );
  // Window 10 active store reverted to firefox-default for tab104
  const tab105 = {
    id: 105,
    windowId: 10,
    url: "about:newtab",
    cookieStoreId: "firefox-default",
    active: true,
    incognito: false,
    pinned: false,
  };
  tracker.handleTabCreated(tab105);
  assert.equal(
    await tracker.resolveSourceCookieStoreId(tab105, { tabs: [] }),
    "firefox-default"
  );

  inheritEnabled = false;
  tracker.handleTabRemoved(105);
  tracker.handleWindowRemoved(10);
  tracker.destroy();
});

test("resolveSourceCookieStoreId falls back to previousTabId tabs.get and lastAccessed when cold", async () => {
  const mock = createMockBrowser({
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        url: "https://personal.example",
        cookieStoreId: "firefox-container-1",
        active: false,
        lastAccessed: 100,
      },
      {
        id: 2,
        windowId: 10,
        index: 1,
        url: "https://work.example",
        cookieStoreId: "firefox-container-2",
        active: false,
        lastAccessed: 500,
      },
      {
        id: 3,
        windowId: 10,
        index: 2,
        url: "about:newtab",
        cookieStoreId: "firefox-default",
        active: true,
        lastAccessed: 900,
      },
    ],
  });

  const tracker = createActiveTabTracker(mock.browser, {
    isInheritModeEnabled: () => true,
  });
  // Cold wake-up: do NOT call init(), only handleTabActivated with previousTabId=2
  tracker.handleTabActivated({ tabId: 3, previousTabId: 2, windowId: 10 });

  const resolvedFromPrev = await tracker.resolveSourceCookieStoreId(
    { id: 3, windowId: 10 },
    { tabs: [] }
  );
  assert.equal(resolvedFromPrev, "firefox-container-2");

  // Without any previousTabId or windowActive, fall back to parentWindow.tabs lastAccessed
  const resolvedFromLastAccessed = await tracker.resolveSourceCookieStoreId(
    { id: 3, windowId: 99 },
    {
      id: 99,
      tabs: [
        {
          id: 1,
          cookieStoreId: "firefox-container-1",
          active: false,
          lastAccessed: 100,
        },
        {
          id: 2,
          cookieStoreId: "firefox-container-2",
          active: false,
          lastAccessed: 500,
        },
        {
          id: 3,
          cookieStoreId: "firefox-default",
          active: true,
          lastAccessed: 900,
        },
      ],
    }
  );
  assert.equal(resolvedFromLastAccessed, "firefox-container-2");

  tracker.destroy();
});
