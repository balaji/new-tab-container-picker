import assert from "node:assert/strict";
import test from "node:test";
import { createExternalLinkWatcher } from "../src/background/external-link-watcher.js";

function createMockExternalBrowser(tabsById = new Map()) {
  return {
    runtime: {
      getURL: (p) => `moz-extension://test/${p}`,
    },
    tabs: {
      async get(tabId) {
        const tab = tabsById.get(tabId);
        if (!tab) throw new Error(`No tab ${tabId}`);
        return { ...tab };
      },
    },
  };
}

test("externalLinkWatcher cold fallback inspects tabs.get when waking up mid-navigation", async () => {
  const tabsById = new Map([
    [
      50,
      {
        id: 50,
        windowId: 10,
        url: "about:blank",
        cookieStoreId: "firefox-default",
        incognito: false,
        pinned: false,
      },
    ],
    [
      51,
      {
        id: 51,
        windowId: 10,
        url: "https://existing-site.example.com",
        cookieStoreId: "firefox-default",
        incognito: false,
        pinned: false,
      },
    ],
  ]);

  const detected = [];
  const watcher = createExternalLinkWatcher(createMockExternalBrowser(tabsById), {
    isEnabled: () => true,
    onExternalLinkDetected: async (details) => {
      detected.push(details);
      return true;
    },
  });

  // Brand-new blank tab on cold wake-up is intercepted
  assert.deepEqual(
    await watcher.handleBeforeRequest(
      {
        tabId: 50,
        type: "main_frame",
        frameId: 0,
        method: "GET",
        url: "https://slack.example.com/link",
        cookieStoreId: "firefox-default",
      },
      { allowColdFallback: true }
    ),
    { cancel: true }
  );

  // Existing tab already on a real URL is NOT intercepted
  assert.deepEqual(
    await watcher.handleBeforeRequest(
      {
        tabId: 51,
        type: "main_frame",
        frameId: 0,
        method: "GET",
        url: "https://typed.example.com/",
        cookieStoreId: "firefox-default",
      },
      { allowColdFallback: true }
    ),
    {}
  );

  assert.deepEqual(detected, [{ tabId: 50, url: "https://slack.example.com/link" }]);

  watcher.destroy();
});

test("externalLinkWatcher handles warm onBeforeRequest-before-tabs.onCreated race without hijacking reloads or settled tabs", async () => {
  const tabsById = new Map([
    [
      60,
      {
        id: 60,
        windowId: 10,
        url: "about:blank",
        cookieStoreId: "firefox-default",
        incognito: false,
        pinned: false,
      },
    ],
    [
      61,
      {
        id: 61,
        windowId: 10,
        url: "https://reload-me.example.com/",
        cookieStoreId: "firefox-default",
        incognito: false,
        pinned: false,
      },
    ],
    [
      62,
      {
        id: 62,
        windowId: 10,
        url: "about:blank",
        cookieStoreId: "firefox-default",
        incognito: false,
        pinned: false,
      },
    ],
  ]);

  const detected = [];
  const logs = [];
  const watcher = createExternalLinkWatcher(createMockExternalBrowser(tabsById), {
    isEnabled: () => true,
    debugLog: (event, data) => logs.push({ event, data }),
    onExternalLinkDetected: async (details) => {
      detected.push(details);
      return true;
    },
  });

  // Warm race: onBeforeRequest arrives BEFORE tabs.onCreated for a brand-new about:blank tab
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 60,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://linear.app/issue/123",
      cookieStoreId: "firefox-default",
    }),
    { cancel: true }
  );
  assert.ok(
    logs.some(
      (entry) =>
        entry.event === "request:match" &&
        entry.data?.tabId === 60 &&
        entry.data?.source === "warm-fallback"
    )
  );

  // Late tabs.onCreated arriving after warm-fallback must not re-arm the tab
  watcher.trackCreatedTab({ id: 60, url: "about:blank" });
  assert.equal(watcher.hasCandidateTab(60), false);

  // Warm Cmd+R reload on an existing tab (tab.url === targetUrl) is NOT intercepted
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 61,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://reload-me.example.com/",
      cookieStoreId: "firefox-default",
    }),
    {}
  );

  // Tab that already settled on about:newtab must NOT trigger warm fallback later
  watcher.trackCreatedTab({ id: 62, url: "about:blank" });
  watcher.handleTabUpdated(
    62,
    { url: "about:newtab" },
    { id: 62, url: "about:newtab" }
  );
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 62,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://typed-after-newtab.example.com/",
      cookieStoreId: "firefox-default",
    }),
    {}
  );

  assert.deepEqual(detected, [{ tabId: 60, url: "https://linear.app/issue/123" }]);

  watcher.destroy();
});

test("externalLinkWatcher cold fallback never hijacks reloads, session restore, or discarded-tab activation of existing tabs", async () => {
  const existingUrl = "https://mail.example.com/inbox";
  const tabsById = new Map([
    [
      70,
      {
        id: 70,
        windowId: 10,
        url: existingUrl,
        cookieStoreId: "firefox-default",
        incognito: false,
        pinned: false,
      },
    ],
  ]);

  const detected = [];
  const watcher = createExternalLinkWatcher(createMockExternalBrowser(tabsById), {
    isEnabled: () => true,
    coldCreateGraceMs: 20,
    onExternalLinkDetected: async (details) => {
      detected.push(details);
      return true;
    },
  });

  const reloadRequest = {
    tabId: 70,
    type: "main_frame",
    frameId: 0,
    method: "GET",
    url: existingUrl,
    cookieStoreId: "firefox-default",
  };

  // Cold wake-up + existing tab reloading its own URL (no tabs.onCreated) is NOT intercepted
  assert.deepEqual(
    await watcher.handleBeforeRequest(reloadRequest, { allowColdFallback: true }),
    {}
  );
  // ...and the tab is settled so later reloads skip tabs.get entirely
  assert.deepEqual(
    await watcher.handleBeforeRequest(reloadRequest, { allowColdFallback: true }),
    {}
  );
  assert.deepEqual(detected, []);

  watcher.destroy();
});

test("externalLinkWatcher cold fallback intercepts a new tab already showing the target URL once tabs.onCreated confirms it", async () => {
  const targetUrl = "https://slack.example.com/archives/C1/p2";
  const tabsById = new Map([
    [
      71,
      {
        id: 71,
        windowId: 10,
        url: targetUrl,
        cookieStoreId: "firefox-default",
        incognito: false,
        pinned: false,
      },
    ],
  ]);

  const detected = [];
  const watcher = createExternalLinkWatcher(createMockExternalBrowser(tabsById), {
    isEnabled: () => true,
    coldCreateGraceMs: 200,
    onExternalLinkDetected: async (details) => {
      detected.push(details);
      return true;
    },
  });

  const pending = watcher.handleBeforeRequest(
    {
      tabId: 71,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: targetUrl,
      cookieStoreId: "firefox-default",
    },
    { allowColdFallback: true }
  );

  // tabs.onCreated is dispatched shortly after onBeforeRequest on the same wake-up
  setTimeout(() => {
    watcher.trackCreatedTab({
      id: 71,
      windowId: 10,
      url: targetUrl,
      cookieStoreId: "firefox-default",
    });
  }, 5);

  assert.deepEqual(await pending, { cancel: true });
  assert.deepEqual(detected, [{ tabId: 71, url: targetUrl }]);
  assert.equal(watcher.hasCandidateTab(71), false);

  watcher.destroy();
});

test("externalLinkWatcher skips session-restored tabs (Cmd+Shift+T) and stamps settled tabs without stamping intercepted tabs", async () => {
  const detected = [];
  const settled = [];
  const restoredTabIds = new Set([80]);

  const watcher = createExternalLinkWatcher(createMockExternalBrowser(), {
    isEnabled: () => true,
    isRestoredTab: async ({ tabId }) => restoredTabIds.has(tabId),
    onTabSettled: (tabId) => settled.push(tabId),
    onExternalLinkDetected: async (details) => {
      detected.push(details);
      return true;
    },
  });

  // Tab 80 restored via Cmd+Shift+T: created with no opener, loads URL with no originUrl -> MUST NOT be intercepted
  watcher.trackCreatedTab({
    id: 80,
    url: "about:blank",
    cookieStoreId: "firefox-container-2",
  });
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 80,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://www.reddit.com/",
      cookieStoreId: "firefox-container-2",
    }),
    {}
  );
  assert.deepEqual(detected, []);
  assert.ok(settled.includes(80));

  // Tab 81 is a genuine external link -> intercepted, NOT stamped as settled
  watcher.trackCreatedTab({
    id: 81,
    url: "about:blank",
    cookieStoreId: "firefox-container-2",
  });
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 81,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://www.reddit.com/",
      cookieStoreId: "firefox-container-2",
    }),
    { cancel: true }
  );
  assert.deepEqual(detected, [{ tabId: 81, url: "https://www.reddit.com/" }]);
  assert.equal(settled.includes(81), false);

  // Tab 82 completes loading (e.g. opened by another extension with originUrl) -> drops candidate and stamps settled
  watcher.trackCreatedTab({
    id: 82,
    url: "about:blank",
    cookieStoreId: "firefox-container-2",
  });
  assert.equal(watcher.hasCandidateTab(82), true);
  watcher.handleTabUpdated(
    82,
    { status: "complete" },
    { id: 82, url: "https://www.reddit.com/", incognito: false }
  );
  assert.equal(watcher.hasCandidateTab(82), false);
  assert.ok(settled.includes(82));

  watcher.destroy();
});
