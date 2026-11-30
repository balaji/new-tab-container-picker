import { DEFAULT_COOKIE_STORE_ID } from "../lib/containers.js";
import { normalizeRequestKey, normalizeStoreKey } from "../lib/tab-detection.js";
import { TtlMap, TtlSet } from "../lib/ttl-store.js";

/**
 * Manage candidate tab TTLs, settled tabs, one-shot allowed navigations, and
 * cold-wake waiter promises for external-link interception.
 * @param {{
 *   candidateTtlMs: number,
 *   allowanceTtlMs: number,
 *   coldCreateGraceMs: number,
 *   onTabSettled?: (tabId: number) => void,
 *   debugLog?: (event: string, data?: Record<string, unknown>) => void,
 * }} deps
 */
export function createCandidateTracker({
  candidateTtlMs,
  allowanceTtlMs,
  coldCreateGraceMs,
  onTabSettled = () => {},
  debugLog = () => {},
}) {
  const candidateTabs = new TtlMap(candidateTtlMs);
  const settledTabs = new Set();
  const allowedNavigations = new TtlSet(allowanceTtlMs);
  /** @type {Map<number, Set<(tracked: boolean) => void>>} */
  const candidateWaiters = new Map();

  function markSettled(tabId, { stamp = true } = {}) {
    settledTabs.add(tabId);
    if (stamp) {
      onTabSettled(tabId);
    }
  }

  function addSettledOnly(tabId) {
    settledTabs.add(tabId);
  }

  function notifyCandidateWaiters(tabId, tracked) {
    const waiters = candidateWaiters.get(tabId);
    if (!waiters) {
      return;
    }
    candidateWaiters.delete(tabId);
    for (const resolve of waiters) {
      resolve(tracked);
    }
  }

  /**
   * Wait briefly for tabs.onCreated to register a tab as a candidate.
   * Reloads, session-restored tabs, and discarded-tab activations never fire
   * tabs.onCreated, so they resolve false after the grace period.
   * @param {number} tabId
   * @returns {Promise<boolean>}
   */
  function waitForCandidate(tabId) {
    if (candidateTabs.has(tabId)) {
      return Promise.resolve(true);
    }
    if (coldCreateGraceMs <= 0) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      let waiters = candidateWaiters.get(tabId);
      if (!waiters) {
        waiters = new Set();
        candidateWaiters.set(tabId, waiters);
      }
      const timerId = setTimeout(() => {
        waiters.delete(settle);
        if (waiters.size === 0 && candidateWaiters.get(tabId) === waiters) {
          candidateWaiters.delete(tabId);
        }
        resolve(false);
      }, coldCreateGraceMs);
      const settle = (tracked) => {
        clearTimeout(timerId);
        resolve(tracked);
      };
      waiters.add(settle);
    });
  }

  function trackCandidate(tabId) {
    candidateTabs.set(tabId, true, candidateTtlMs, () => {
      markSettled(tabId);
      debugLog("candidate:expired", { tabId });
    });
    notifyCandidateWaiters(tabId, true);
  }

  function clearCandidate(tabId) {
    candidateTabs.delete(tabId);
  }

  function clearTab(tabId) {
    candidateTabs.delete(tabId);
    settledTabs.delete(tabId);
  }

  /**
   * Register a one-shot bypass for a URL+container pair about to be opened by our
   * picker so it is never re-intercepted even when opened in a named container.
   * @param {string} rawUrl
   * @param {string} [cookieStoreId]
   */
  function allowNextNavigation(rawUrl, cookieStoreId = DEFAULT_COOKIE_STORE_ID) {
    const urlKey = normalizeRequestKey(rawUrl);
    if (!urlKey) {
      return;
    }
    const storeKey = normalizeStoreKey(cookieStoreId, DEFAULT_COOKIE_STORE_ID);
    allowedNavigations.add({ urlKey, storeKey }, allowanceTtlMs);
  }

  function consumeAllowedNavigation(rawUrl, cookieStoreId) {
    const urlKey = normalizeRequestKey(rawUrl);
    if (!urlKey) {
      return false;
    }
    const storeKey = normalizeStoreKey(cookieStoreId, DEFAULT_COOKIE_STORE_ID);

    for (const entry of allowedNavigations) {
      if (entry.urlKey === urlKey && entry.storeKey === storeKey) {
        allowedNavigations.delete(entry);
        return true;
      }
    }
    return false;
  }

  function clearAll() {
    candidateTabs.clear();
    settledTabs.clear();
    allowedNavigations.clear();
    for (const tabId of [...candidateWaiters.keys()]) {
      notifyCandidateWaiters(tabId, false);
    }
  }

  return {
    markSettled,
    addSettledOnly,
    isSettled: (tabId) => settledTabs.has(tabId),
    hasCandidate: (tabId) => candidateTabs.has(tabId),
    trackCandidate,
    clearCandidate,
    clearTab,
    waitForCandidate,
    allowNextNavigation,
    consumeAllowedNavigation,
    clearAll,
  };
}
