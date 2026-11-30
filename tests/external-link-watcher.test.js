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

test("externalLinkWatcher tracks eligible newly created tabs and intercepts first HTTP(S) GET main_frame request", async () => {
  const detected = [];
  const watcher = createExternalLinkWatcher(createMockExternalBrowser(), {
    isEnabled: () => true,
    onExternalLinkDetected: async (details) => {
      detected.push(details);
      return true;
    },
  });

  // Ineligible tabs are never tracked
  watcher.trackCreatedTab({ id: 1, url: "about:newtab" });
  watcher.trackCreatedTab({ id: 2, url: "about:blank", openerTabId: 99 });
  watcher.trackCreatedTab({ id: 3, url: "about:blank", incognito: true });
  watcher.trackCreatedTab({ id: 4, url: "about:blank", pinned: true });
  watcher.trackCreatedTab({
    id: 6,
    url: "moz-extension://test/src/picker/picker.html?mode=tab",
  });
  watcher.trackCreatedTab({ id: 7, url: "about:preferences" });

  for (const id of [1, 2, 3, 4, 6, 7]) {
    assert.equal(watcher.hasCandidateTab(id), false);
  }

  // External link inheriting an active container tab IS tracked and intercepted
  watcher.trackCreatedTab({
    id: 5,
    url: "about:blank",
    cookieStoreId: "firefox-container-2",
  });
  assert.equal(watcher.hasCandidateTab(5), true);
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 5,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://github.com/org/repo/pull/2994",
      cookieStoreId: "firefox-container-2",
    }),
    { cancel: true }
  );
  assert.deepEqual(detected, [
    { tabId: 5, url: "https://github.com/org/repo/pull/2994" },
  ]);

  // One-shot allowNextNavigation permits picker-created container tab (even with #hash) once
  watcher.allowNextNavigation(
    "https://github.com/org/repo/pull/2994#discussion",
    "firefox-container-2"
  );
  watcher.trackCreatedTab({
    id: 8,
    url: "about:blank",
    cookieStoreId: "firefox-container-2",
  });
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 8,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://github.com/org/repo/pull/2994",
      cookieStoreId: "firefox-container-2",
    }),
    {}
  );
  assert.equal(detected.length, 1);

  // Eligible external-link tab starts as about:blank
  watcher.trackCreatedTab({
    id: 20,
    url: "about:blank",
    cookieStoreId: "firefox-default",
  });
  assert.equal(watcher.hasCandidateTab(20), true);

  // Page-initiated request (with originUrl) is ignored and preserves non-interception
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 20,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://example.com/from-page",
      originUrl: "https://referrer.example.com/",
      cookieStoreId: "firefox-default",
    }),
    {}
  );
  assert.equal(watcher.hasCandidateTab(20), true);

  // Actual external-app request (no originUrl) is intercepted and cancelled
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 20,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://example.com/external?token=123",
      cookieStoreId: "firefox-default",
    }),
    { cancel: true }
  );
  assert.equal(watcher.hasCandidateTab(20), false);
  assert.deepEqual(detected, [
    { tabId: 5, url: "https://github.com/org/repo/pull/2994" },
    { tabId: 20, url: "https://example.com/external?token=123" },
  ]);

  // Subsequent request on same tab is no longer a candidate
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 20,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "https://example.com/second",
      cookieStoreId: "firefox-default",
    }),
    {}
  );
  assert.equal(detected.length, 2);

  watcher.destroy();
});

test("externalLinkWatcher drops candidates on about:newtab, removal, TTL expiry, and ignores non-GET/subframe/non-HTTP/container requests", async () => {
  const detected = [];
  const ignored = new Set([40]);
  const watcher = createExternalLinkWatcher(createMockExternalBrowser(), {
    isEnabled: () => true,
    isTabIgnored: (id) => ignored.has(id),
    candidateTtlMs: 30,
    onExternalLinkDetected: async (details) => {
      detected.push(details);
      return true;
    },
  });

  // Transitioning to about:newtab clears candidate so typing a URL later is not intercepted
  watcher.trackCreatedTab({ id: 30, url: "about:blank" });
  assert.equal(watcher.hasCandidateTab(30), true);
  watcher.handleTabUpdated(
    30,
    { url: "about:newtab" },
    { id: 30, url: "about:newtab" }
  );
  assert.equal(watcher.hasCandidateTab(30), false);

  // Closing clears candidate
  watcher.trackCreatedTab({ id: 31, url: "about:blank" });
  watcher.handleTabRemoved(31);
  assert.equal(watcher.hasCandidateTab(31), false);

  // TTL expires candidate (e.g., Customize Toolbar tab that stays about:blank)
  watcher.trackCreatedTab({ id: 32, url: "about:blank", title: "Customize Firefox" });
  assert.equal(watcher.hasCandidateTab(32), true);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(watcher.hasCandidateTab(32), false);

  // Ignored tab is skipped
  watcher.trackCreatedTab({ id: 40, url: "about:blank" });
  assert.equal(watcher.hasCandidateTab(40), false);

  // Non-GET, subframe, incognito, and non-HTTP requests are ignored
  watcher.trackCreatedTab({ id: 41, url: "about:blank" });
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 41,
      type: "sub_frame",
      frameId: 1,
      method: "GET",
      url: "https://example.com",
    }),
    {}
  );
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 41,
      type: "main_frame",
      frameId: 0,
      method: "POST",
      url: "https://example.com",
    }),
    {}
  );
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 41,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      incognito: true,
      url: "https://example.com",
    }),
    {}
  );
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 41,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url: "about:config",
    }),
    {}
  );
  assert.equal(detected.length, 0);

  watcher.destroy();
});

test("externalLinkWatcher consumes one-shot allowance when our own picker request carries originUrl so repeated clicks still show picker", async () => {
  const detected = [];
  const watcher = createExternalLinkWatcher(createMockExternalBrowser(), {
    isEnabled: () => true,
    onExternalLinkDetected: async (details) => {
      detected.push(details);
      return true;
    },
  });

  const url = "https://example.com/same-link";

  // Picker registers a one-shot allowance, then Firefox delivers originUrl from our extension
  watcher.allowNextNavigation(url, "firefox-default");
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 70,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url,
      originUrl: "moz-extension://test/src/picker/picker.html?mode=tab",
      cookieStoreId: "firefox-default",
    }),
    {}
  );

  // Clicking the exact same external link again immediately MUST still trigger the picker
  watcher.trackCreatedTab({
    id: 71,
    url: "about:blank",
    cookieStoreId: "firefox-default",
  });
  assert.deepEqual(
    await watcher.handleBeforeRequest({
      tabId: 71,
      type: "main_frame",
      frameId: 0,
      method: "GET",
      url,
      cookieStoreId: "firefox-default",
    }),
    { cancel: true }
  );
  assert.deepEqual(detected, [{ tabId: 71, url }]);

  watcher.destroy();
});
