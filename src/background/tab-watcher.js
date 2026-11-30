import {
  classifyTabUrl,
  getEffectiveTabUrl,
  shouldIgnoreCreatedTab,
} from "../lib/tab-detection.js";
import { TtlMap, TtlSet } from "../lib/ttl-store.js";
import { isOwnPickerTab, isOwnPickerUrl } from "./browser-actions.js";

export const DEFAULT_PENDING_TIMEOUT_MS = 500;
export const DEFAULT_IGNORED_TAB_TTL_MS = 5000;
export const DEFAULT_EXPECTED_OWN_TAB_TTL_MS = 2000;

/**
 * Track newly created tabs, resolve pending about:blank transitions, and ignore self-created tabs.
 * @param {object} browserApi
 * @param {{
 *   isEnabled?: () => boolean,
 *   onNewTabDetected?: (tab: object) => Promise<void> | void,
 *   pendingTimeoutMs?: number,
 *   ignoredTabTtlMs?: number,
 * }} [deps]
 */
export function createTabWatcher(browserApi, deps = {}) {
  const isEnabled = deps.isEnabled ?? (() => true);
  const onNewTabDetected = deps.onNewTabDetected ?? (() => {});
  const pendingTimeoutMs = deps.pendingTimeoutMs ?? DEFAULT_PENDING_TIMEOUT_MS;
  const ignoredTabTtlMs = deps.ignoredTabTtlMs ?? DEFAULT_IGNORED_TAB_TTL_MS;

  const pendingTabs = new TtlMap(pendingTimeoutMs);
  const ignoredTabIds = new TtlSet(ignoredTabTtlMs);
  let expectedOwnTabUntil = 0;

  function shouldIgnore(tab) {
    return shouldIgnoreCreatedTab(tab, {
      enabled: isEnabled(),
      ignoredTabIds,
    });
  }

  /**
   * Temporarily mark a tab ID as ignored so self-created container tabs do not re-trigger.
   * @param {number} tabId
   */
  function ignoreTab(tabId) {
    if (typeof tabId !== "number") {
      return;
    }
    ignoredTabIds.add(tabId, ignoredTabTtlMs);
  }

  /**
   * Expect the next newly created new-tab page to be opened by the extension itself
   * (e.g. the toolbar popup choosing Default), so it must not re-trigger the picker.
   * @param {number} [ttlMs]
   */
  function expectOwnNewTab(ttlMs = DEFAULT_EXPECTED_OWN_TAB_TTL_MS) {
    expectedOwnTabUntil = Date.now() + ttlMs;
  }

  function consumeExpectedOwnTab(tab) {
    if (expectedOwnTabUntil === 0) {
      return false;
    }
    const active = Date.now() <= expectedOwnTabUntil;
    expectedOwnTabUntil = 0;
    if (active && typeof tab?.id === "number") {
      ignoreTab(tab.id);
      return true;
    }
    return false;
  }

  async function resolvePendingTab(tabId) {
    let freshTab;
    try {
      freshTab = await browserApi.tabs.get(tabId);
    } catch {
      return;
    }

    if (
      isOwnPickerTab(browserApi.runtime, freshTab) ||
      shouldIgnore(freshTab)
    ) {
      return;
    }

    const freshKind = classifyTabUrl(getEffectiveTabUrl(freshTab));
    if (freshTab.active && freshKind === "newtab") {
      try {
        await onNewTabDetected(freshTab);
      } catch {
        // Prevent unhandled rejection from timer callback
      }
    }
  }

  /**
   * Inspect a newly created tab and trigger immediately or wait for URL resolution.
   * @param {object} tab
   * @returns {Promise<void>}
   */
  async function handleTabCreated(tab) {
    if (isOwnPickerTab(browserApi.runtime, tab) || shouldIgnore(tab)) {
      return;
    }

    const urlKind = classifyTabUrl(getEffectiveTabUrl(tab));
    if (urlKind === "other") {
      return;
    }

    if (consumeExpectedOwnTab(tab)) {
      return;
    }

    if (urlKind === "newtab") {
      await onNewTabDetected(tab);
      return;
    }

    // urlKind === "pending": wait briefly for Firefox's about:blank -> about:newtab transition.
    // Never trigger while the tab remains about:blank, because external app links, Customize
    // Toolbar, and slow navigations all start (or stay) at about:blank.
    pendingTabs.set(tab.id, tab, pendingTimeoutMs, (expiredTabId) => {
      void resolvePendingTab(expiredTabId);
    });
  }

  /**
   * Handle URL or load-status transitions on tabs waiting for pending resolution.
   * @param {number} tabId
   * @param {object} changeInfo
   * @param {object} updatedTab
   * @returns {Promise<void>}
   */
  async function handleTabUpdated(tabId, changeInfo, updatedTab) {
    if (!pendingTabs.has(tabId)) {
      return;
    }

    if (
      isOwnPickerUrl(browserApi.runtime, changeInfo?.url) ||
      isOwnPickerTab(browserApi.runtime, updatedTab)
    ) {
      pendingTabs.delete(tabId);
      return;
    }

    const effectiveKind = classifyTabUrl(getEffectiveTabUrl(updatedTab));
    if (effectiveKind === "other") {
      pendingTabs.delete(tabId);
      return;
    }

    if (changeInfo?.url !== undefined) {
      const nextKind = classifyTabUrl(changeInfo.url);
      if (nextKind === "newtab") {
        pendingTabs.delete(tabId);
        if (!shouldIgnore(updatedTab)) {
          await onNewTabDetected(updatedTab);
        }
        return;
      }
      if (nextKind === "other") {
        pendingTabs.delete(tabId);
        return;
      }
    }

    if (changeInfo?.status === "complete" && effectiveKind === "newtab") {
      pendingTabs.delete(tabId);
      if (updatedTab?.active && !shouldIgnore(updatedTab)) {
        await onNewTabDetected(updatedTab);
      }
    }
  }

  /**
   * Clear pending and ignored tracking for a closed tab.
   * @param {number} tabId
   */
  function handleTabRemoved(tabId) {
    pendingTabs.delete(tabId);
    ignoredTabIds.delete(tabId);
  }

  /**
   * Cancel all pending and ignored tab timers.
   */
  function destroy() {
    pendingTabs.clear();
    ignoredTabIds.clear();
    expectedOwnTabUntil = 0;
  }

  return {
    ignoreTab,
    expectOwnNewTab,
    isTabIgnored: (tabId) => ignoredTabIds.has(tabId),
    hasPendingTab: (tabId) => pendingTabs.has(tabId),
    handleTabCreated,
    handleTabUpdated,
    handleTabRemoved,
    destroy,
  };
}
