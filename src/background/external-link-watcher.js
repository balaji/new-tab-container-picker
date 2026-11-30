import {
  classifyTabUrl,
  getEffectiveTabUrl,
  parseHttpUrl,
} from "../lib/tab-detection.js";
import { isOwnPickerTab, isOwnPickerUrl } from "./browser-actions.js";
import { createCandidateTracker } from "./candidate-tracker.js";

export const DEFAULT_CANDIDATE_TTL_MS = 5000;
export const DEFAULT_ALLOWANCE_TTL_MS = 5000;
export const DEFAULT_COLD_CREATE_GRACE_MS = 150;

/**
 * Track newly created no-opener tabs (including those inheriting an active tab's
 * container) and intercept their initial HTTP(S) main_frame request via
 * webRequest.onBeforeRequest before cookies or network traffic are sent.
 * @param {object} browserApi
 * @param {{
 *   isEnabled?: () => boolean,
 *   isInitialized?: () => boolean,
 *   isTabIgnored?: (tabId: number) => boolean,
 *   isRestoredTab?: (details: { tabId: number, url: string, cookieStoreId?: string }) => Promise<boolean> | boolean,
 *   onTabSettled?: (tabId: number) => void,
 *   onExternalLinkDetected?: (details: { tabId: number, url: string }) => Promise<boolean> | boolean,
 *   debugLog?: (event: string, data?: Record<string, unknown>) => void,
 *   candidateTtlMs?: number,
 *   allowanceTtlMs?: number,
 *   coldCreateGraceMs?: number,
 * }} [deps]
 */
export function createExternalLinkWatcher(browserApi, deps = {}) {
  const isEnabled = deps.isEnabled ?? (() => false);
  const isInitialized = deps.isInitialized ?? (() => true);
  const isTabIgnored = deps.isTabIgnored ?? (() => false);
  const isRestoredTab = deps.isRestoredTab ?? (() => false);
  const onTabSettled =
    typeof deps.onTabSettled === "function" ? deps.onTabSettled : () => {};
  const onExternalLinkDetected = deps.onExternalLinkDetected ?? (() => false);
  const debugLog = typeof deps.debugLog === "function" ? deps.debugLog : () => {};

  const tracker = createCandidateTracker({
    candidateTtlMs: deps.candidateTtlMs ?? DEFAULT_CANDIDATE_TTL_MS,
    allowanceTtlMs: deps.allowanceTtlMs ?? DEFAULT_ALLOWANCE_TTL_MS,
    coldCreateGraceMs: deps.coldCreateGraceMs ?? DEFAULT_COLD_CREATE_GRACE_MS,
    onTabSettled,
    debugLog,
  });

  function isOwnExtensionOrigin(url) {
    if (typeof url !== "string" || url.length === 0) {
      return false;
    }
    if (isOwnPickerUrl(browserApi.runtime, url)) {
      return true;
    }
    if (typeof browserApi.runtime?.getURL === "function") {
      const originPrefix = browserApi.runtime.getURL("");
      return originPrefix.length > 0 && url.startsWith(originPrefix);
    }
    return false;
  }

  function isOwnTab(tab) {
    return isOwnPickerTab(browserApi.runtime, tab);
  }

  /**
   * Synchronously record a newly created tab as a candidate for external-link interception.
   * Must be called before any async awaits in tabs.onCreated so webRequest.onBeforeRequest
   * sees the tab ID immediately.
   * @param {object} tab
   */
  function trackCreatedTab(tab) {
    if (isInitialized() && !isEnabled()) {
      return;
    }

    if (!tab || typeof tab.id !== "number") {
      return;
    }

    if (tracker.isSettled(tab.id)) {
      debugLog("track:skip", { tabId: tab.id, reason: "already-settled" });
      return;
    }

    if (
      tab.incognito === true ||
      tab.pinned === true ||
      tab.openerTabId !== undefined ||
      isTabIgnored(tab.id) ||
      isOwnTab(tab)
    ) {
      tracker.markSettled(tab.id, {
        stamp: tab.incognito !== true && !isOwnTab(tab),
      });
      const reason =
        tab.incognito === true
          ? "incognito"
          : tab.pinned === true
            ? "pinned"
            : tab.openerTabId !== undefined
              ? "openerTabId"
              : isTabIgnored(tab.id)
                ? "ignored"
                : "own-tab";
      debugLog("track:skip", {
        tabId: tab.id,
        reason,
        url: tab.url,
        openerTabId: tab.openerTabId,
        cookieStoreId: tab.cookieStoreId,
      });
      return;
    }

    const effectiveUrl = getEffectiveTabUrl(tab);
    const urlKind = classifyTabUrl(effectiveUrl);
    if (urlKind !== "pending" && parseHttpUrl(effectiveUrl) === null) {
      tracker.markSettled(tab.id);
      debugLog("track:skip", {
        tabId: tab.id,
        reason: `url-kind:${urlKind}`,
        url: effectiveUrl,
        cookieStoreId: tab.cookieStoreId,
      });
      return;
    }

    tracker.trackCandidate(tab.id);
    debugLog("track:candidate", {
      tabId: tab.id,
      url: tab.url,
      pendingUrl: tab.pendingUrl,
      cookieStoreId: tab.cookieStoreId,
      windowId: tab.windowId,
      index: tab.index,
      initialized: isInitialized(),
    });
  }

  /**
   * Drop candidate status if the tab settles on about:newtab, the picker, or a non-HTTP page.
   * Also record unseen tabs that settle on non-pending pages so warm fallback never matches them.
   * @param {number} tabId
   * @param {object} changeInfo
   * @param {object} updatedTab
   */
  function handleTabUpdated(tabId, changeInfo, updatedTab) {
    if (!tracker.hasCandidate(tabId)) {
      if (isInitialized() && !isEnabled()) {
        return;
      }
      if (
        changeInfo?.url !== undefined &&
        classifyTabUrl(changeInfo.url) === "newtab"
      ) {
        tracker.markSettled(tabId, {
          stamp: updatedTab?.incognito !== true && !isOwnTab(updatedTab),
        });
      } else if (
        changeInfo?.status === "complete" &&
        classifyTabUrl(getEffectiveTabUrl(updatedTab)) === "other"
      ) {
        tracker.markSettled(tabId, {
          stamp: updatedTab?.incognito !== true && !isOwnTab(updatedTab),
        });
      }
      return;
    }

    if (
      isOwnPickerUrl(browserApi.runtime, changeInfo?.url) ||
      isOwnTab(updatedTab)
    ) {
      tracker.clearCandidate(tabId);
      tracker.markSettled(tabId, { stamp: false });
      debugLog("update:drop", { tabId, reason: "own-tab", url: changeInfo?.url });
      return;
    }

    if (changeInfo?.url !== undefined) {
      const nextKind = classifyTabUrl(changeInfo.url);
      if (nextKind === "newtab") {
        tracker.clearCandidate(tabId);
        tracker.markSettled(tabId, { stamp: updatedTab?.incognito !== true });
        debugLog("update:drop", { tabId, reason: "newtab", url: changeInfo.url });
        return;
      }
      if (nextKind === "other" && parseHttpUrl(changeInfo.url) === null) {
        tracker.clearCandidate(tabId);
        tracker.markSettled(tabId, { stamp: updatedTab?.incognito !== true });
        debugLog("update:drop", {
          tabId,
          reason: "non-http",
          url: changeInfo.url,
        });
        return;
      }
    }

    if (
      changeInfo?.status === "complete" &&
      classifyTabUrl(getEffectiveTabUrl(updatedTab)) === "other"
    ) {
      tracker.clearCandidate(tabId);
      tracker.markSettled(tabId, { stamp: updatedTab?.incognito !== true });
      debugLog("update:drop", {
        tabId,
        reason: "load-complete",
        url: getEffectiveTabUrl(updatedTab),
      });
    }
  }

  /**
   * Clear candidate and settled tracking when a tab is closed.
   * @param {number} tabId
   */
  function handleTabRemoved(tabId) {
    tracker.clearTab(tabId);
  }

  async function resolveFallbackCandidate(tabId, targetUrl, allowColdFallback) {
    // Handle both cold wake-up and warm races where webRequest.onBeforeRequest
    // arrives before tabs.onCreated. A tab still on "pending" (about:blank / empty)
    // is a brand-new tab. On cold wake-up, Firefox may already report the target
    // URL on the new tab, but that is indistinguishable from a Cmd+R reload,
    // session restore, or discarded-tab activation of an existing tab. Only accept
    // it when tabs.onCreated confirms the tab was just created.
    try {
      const freshTab = await browserApi.tabs.get(tabId);
      const freshUrl = getEffectiveTabUrl(freshTab);
      const freshKind = classifyTabUrl(freshUrl);
      const isEligibleTab = Boolean(
        freshTab &&
          freshTab.incognito !== true &&
          freshTab.pinned !== true &&
          freshTab.openerTabId === undefined &&
          !isOwnTab(freshTab)
      );

      let urlMatchesFallback =
        freshKind === "pending" || tracker.hasCandidate(tabId);
      if (
        !urlMatchesFallback &&
        isEligibleTab &&
        allowColdFallback &&
        parseHttpUrl(freshUrl) === targetUrl
      ) {
        urlMatchesFallback = await tracker.waitForCandidate(tabId);
      }
      tracker.clearCandidate(tabId);

      if (isEligibleTab && urlMatchesFallback) {
        tracker.addSettledOnly(tabId);
        return allowColdFallback ? "cold-fallback" : "warm-fallback";
      }

      tracker.markSettled(tabId, {
        stamp: freshTab?.incognito !== true && !isOwnTab(freshTab),
      });
      debugLog("request:skip", {
        tabId,
        reason: "fallback-ineligible",
        url: targetUrl,
        allowColdFallback: Boolean(allowColdFallback),
        freshUrl,
        freshKind,
        freshOpenerTabId: freshTab?.openerTabId,
        freshIncognito: freshTab?.incognito,
        freshPinned: freshTab?.pinned,
      });
      return null;
    } catch (error) {
      debugLog("request:skip", {
        tabId,
        reason: "fallback-tabs-get-failed",
        url: targetUrl,
        error: error?.message,
      });
      return null;
    }
  }

  /**
   * Blocking webRequest.onBeforeRequest handler. Returns { cancel: true } when the
   * external link is handed off to the container picker, or {} to let it load normally.
   * @param {object} details
   * @param {{ allowColdFallback?: boolean }} [options]
   * @returns {Promise<{ cancel?: boolean }>}
   */
  async function handleBeforeRequest(details, options = {}) {
    if (!isEnabled()) {
      return {};
    }

    if (
      !details ||
      typeof details.tabId !== "number" ||
      details.tabId < 0 ||
      details.type !== "main_frame"
    ) {
      return {};
    }

    if (typeof details.frameId === "number" && details.frameId !== 0) {
      return {};
    }

    if (details.method && details.method !== "GET") {
      debugLog("request:skip", {
        tabId: details.tabId,
        reason: `method:${details.method}`,
        url: details.url,
      });
      return {};
    }

    if (details.incognito === true) {
      return {};
    }

    const targetUrl = parseHttpUrl(details.url);
    if (!targetUrl) {
      return {};
    }

    // Requests initiated by an existing web page or extension carry originUrl.
    // Consume any matching one-shot allowance if our own extension initiated this
    // navigation so the allowance never leaks to suppress the next external click.
    if (details.originUrl) {
      if (isOwnExtensionOrigin(details.originUrl)) {
        tracker.consumeAllowedNavigation(targetUrl, details.cookieStoreId);
      }
      debugLog("request:skip", {
        tabId: details.tabId,
        reason: "originUrl",
        url: details.url,
        originUrl: details.originUrl,
      });
      return {};
    }

    if (tracker.consumeAllowedNavigation(targetUrl, details.cookieStoreId)) {
      tracker.clearCandidate(details.tabId);
      tracker.markSettled(details.tabId);
      debugLog("request:skip", {
        tabId: details.tabId,
        reason: "allowed-navigation",
        url: targetUrl,
        cookieStoreId: details.cookieStoreId,
      });
      return {};
    }

    if (isTabIgnored(details.tabId)) {
      tracker.clearCandidate(details.tabId);
      tracker.markSettled(details.tabId, { stamp: false });
      debugLog("request:skip", {
        tabId: details.tabId,
        reason: "tab-ignored",
        url: targetUrl,
      });
      return {};
    }

    let matchSource = null;
    if (tracker.hasCandidate(details.tabId)) {
      tracker.clearCandidate(details.tabId);
      tracker.addSettledOnly(details.tabId);
      matchSource = "candidate";
    } else if (
      !tracker.isSettled(details.tabId) &&
      typeof browserApi.tabs?.get === "function"
    ) {
      matchSource = await resolveFallbackCandidate(
        details.tabId,
        targetUrl,
        options.allowColdFallback
      );
    } else {
      debugLog("request:skip", {
        tabId: details.tabId,
        reason: tracker.isSettled(details.tabId) ? "settled" : "not-candidate",
        url: targetUrl,
        allowColdFallback: Boolean(options.allowColdFallback),
      });
    }

    if (!matchSource) {
      return {};
    }

    if (
      await isRestoredTab({
        tabId: details.tabId,
        url: targetUrl,
        cookieStoreId: details.cookieStoreId,
      })
    ) {
      tracker.markSettled(details.tabId);
      debugLog("request:skip", {
        tabId: details.tabId,
        reason: "session-restored",
        url: targetUrl,
        cookieStoreId: details.cookieStoreId,
      });
      return {};
    }

    debugLog("request:match", {
      tabId: details.tabId,
      source: matchSource,
      url: targetUrl,
      cookieStoreId: details.cookieStoreId,
    });

    const intercepted = await onExternalLinkDetected({
      tabId: details.tabId,
      url: targetUrl,
    });

    if (!intercepted) {
      onTabSettled(details.tabId);
    }

    return intercepted ? { cancel: true } : {};
  }

  return {
    trackCreatedTab,
    allowNextNavigation: tracker.allowNextNavigation,
    handleTabUpdated,
    handleTabRemoved,
    handleBeforeRequest,
    hasCandidateTab: tracker.hasCandidate,
    clearAll: tracker.clearAll,
    destroy: tracker.clearAll,
  };
}
