import { DEFAULT_COOKIE_STORE_ID } from "../lib/containers.js";
import {
  classifyTabUrl,
  getEffectiveTabUrl,
  normalizeStoreKey,
} from "../lib/tab-detection.js";
import { TtlMap, TtlSet } from "../lib/ttl-store.js";
import { isOwnPickerTab } from "./browser-actions.js";

export const ACTIVE_TABS_SESSION_KEY = "ntcp.activeTabsByWindow.v1";
export const DEFAULT_CAPTURED_SOURCE_TTL_MS = 5000;

/**
 * Track the active (and previous) tab's cookieStoreId per window so `inherit-current`
 * new-tab mode can resolve the source container immediately and across MV3 wake-ups.
 * @param {object} browserApi
 * @param {{
 *   isInheritModeEnabled?: () => boolean,
 *   isTabIgnored?: (tabId: number) => boolean,
 *   capturedSourceTtlMs?: number,
 * }} [deps]
 */
export function createActiveTabTracker(browserApi, deps = {}) {
  const isInheritModeEnabled = deps.isInheritModeEnabled ?? (() => false);
  const isTabIgnored = deps.isTabIgnored ?? (() => false);
  const capturedSourceTtlMs =
    deps.capturedSourceTtlMs ?? DEFAULT_CAPTURED_SOURCE_TTL_MS;

  const windowActive = new Map();
  const tabCookieStores = new Map();
  const capturedSources = new TtlMap(capturedSourceTtlMs);
  const pendingPlaceholders = new TtlSet(capturedSourceTtlMs);
  const previousTabIds = new TtlMap(capturedSourceTtlMs);
  const seenLiveActivationWindows = new Set();

  function isValidTabEntry(entry) {
    return Boolean(
      entry &&
        typeof entry === "object" &&
        typeof entry.tabId === "number" &&
        (entry.cookieStoreId === null || typeof entry.cookieStoreId === "string")
    );
  }

  async function persistWindowActive() {
    if (typeof browserApi?.storage?.session?.set !== "function") {
      return;
    }
    const snapshot = {};
    for (const [windowId, entry] of windowActive.entries()) {
      if (isValidTabEntry(entry?.active)) {
        snapshot[String(windowId)] = {
          active: {
            tabId: entry.active.tabId,
            cookieStoreId: entry.active.cookieStoreId ?? null,
          },
          previous: isValidTabEntry(entry.previous)
            ? {
                tabId: entry.previous.tabId,
                cookieStoreId: entry.previous.cookieStoreId ?? null,
              }
            : null,
        };
      }
    }
    try {
      await browserApi.storage.session.set({
        [ACTIVE_TABS_SESSION_KEY]: snapshot,
      });
    } catch {
      // Best-effort session persistence
    }
  }

  async function hydrateFromSession() {
    if (typeof browserApi?.storage?.session?.get !== "function") {
      return;
    }
    let stored;
    try {
      stored = await browserApi.storage.session.get(ACTIVE_TABS_SESSION_KEY);
    } catch {
      return;
    }
    const raw = stored?.[ACTIVE_TABS_SESSION_KEY];
    if (!raw || typeof raw !== "object") {
      return;
    }
    for (const [winKey, entry] of Object.entries(raw)) {
      const windowId = Number(winKey);
      if (
        !Number.isFinite(windowId) ||
        seenLiveActivationWindows.has(windowId) ||
        windowActive.has(windowId) ||
        !isValidTabEntry(entry?.active)
      ) {
        continue;
      }
      windowActive.set(windowId, {
        active: {
          tabId: entry.active.tabId,
          cookieStoreId: normalizeStoreKey(entry.active.cookieStoreId),
        },
        previous: isValidTabEntry(entry.previous)
          ? {
              tabId: entry.previous.tabId,
              cookieStoreId: normalizeStoreKey(entry.previous.cookieStoreId),
            }
          : null,
      });
    }
  }

  function isPotentialNewTabPlaceholder(tab) {
    if (
      !tab ||
      typeof tab.id !== "number" ||
      typeof tab.windowId !== "number" ||
      tab.incognito === true ||
      tab.pinned === true ||
      tab.openerTabId !== undefined
    ) {
      return false;
    }
    const store = normalizeStoreKey(tab.cookieStoreId, DEFAULT_COOKIE_STORE_ID);
    if (store !== DEFAULT_COOKIE_STORE_ID) {
      return false;
    }
    if (isOwnPickerTab(browserApi?.runtime, tab) || isTabIgnored(tab.id)) {
      return false;
    }
    return classifyTabUrl(getEffectiveTabUrl(tab)) !== "other";
  }

  function resolveCandidateStore(candidate) {
    if (!candidate || typeof candidate.tabId !== "number") {
      return null;
    }
    if (isInheritModeEnabled() && capturedSources.has(candidate.tabId)) {
      return capturedSources.get(candidate.tabId);
    }
    return (
      normalizeStoreKey(candidate.cookieStoreId) ??
      normalizeStoreKey(tabCookieStores.get(candidate.tabId))
    );
  }

  async function init() {
    await hydrateFromSession();
    if (typeof browserApi?.tabs?.query !== "function") {
      return;
    }
    let activeTabs;
    try {
      activeTabs = await browserApi.tabs.query({ active: true });
    } catch {
      return;
    }
    if (!Array.isArray(activeTabs)) {
      return;
    }
    for (const tab of activeTabs) {
      if (
        !tab ||
        tab.active !== true ||
        tab.incognito === true ||
        typeof tab.id !== "number" ||
        typeof tab.windowId !== "number"
      ) {
        continue;
      }
      const store = normalizeStoreKey(tab.cookieStoreId, DEFAULT_COOKIE_STORE_ID);
      if (!tabCookieStores.has(tab.id)) {
        tabCookieStores.set(tab.id, store);
      }
      if (!seenLiveActivationWindows.has(tab.windowId)) {
        const existing = windowActive.get(tab.windowId);
        windowActive.set(tab.windowId, {
          active: { tabId: tab.id, cookieStoreId: store },
          previous: existing?.previous ?? null,
        });
      }
    }
    await persistWindowActive();
  }

  function handleTabCreated(tab) {
    if (!tab || typeof tab.id !== "number" || tab.incognito === true) {
      return;
    }
    tabCookieStores.set(
      tab.id,
      normalizeStoreKey(tab.cookieStoreId, DEFAULT_COOKIE_STORE_ID)
    );

    if (!isPotentialNewTabPlaceholder(tab)) {
      return;
    }
    pendingPlaceholders.add(tab.id, capturedSourceTtlMs);

    const entry = windowActive.get(tab.windowId);
    const candidate =
      entry?.active && entry.active.tabId !== tab.id
        ? entry.active
        : entry?.previous && entry.previous.tabId !== tab.id
          ? entry.previous
          : null;
    const resolved = resolveCandidateStore(candidate);
    if (resolved) {
      capturedSources.set(tab.id, resolved, capturedSourceTtlMs);
    }
  }

  async function fetchAndFillActiveStore(tabId, windowId) {
    if (typeof browserApi?.tabs?.get !== "function") {
      return;
    }
    try {
      const tab = await browserApi.tabs.get(tabId);
      if (!tab || tab.incognito === true) {
        return;
      }
      const store = normalizeStoreKey(tab.cookieStoreId, DEFAULT_COOKIE_STORE_ID);
      tabCookieStores.set(tabId, store);
      const entry = windowActive.get(windowId);
      if (
        entry?.active?.tabId === tabId &&
        !(isInheritModeEnabled() && capturedSources.has(tabId))
      ) {
        entry.active.cookieStoreId = store;
        await persistWindowActive();
      }
    } catch {
      // Tab may already be closed
    }
  }

  function handleTabActivated(activeInfo) {
    if (
      !activeInfo ||
      typeof activeInfo.tabId !== "number" ||
      typeof activeInfo.windowId !== "number"
    ) {
      return;
    }
    const { tabId, windowId, previousTabId } = activeInfo;
    seenLiveActivationWindows.add(windowId);

    if (typeof previousTabId === "number" && previousTabId !== tabId) {
      previousTabIds.set(tabId, previousTabId, capturedSourceTtlMs);
      if (pendingPlaceholders.has(tabId) && !capturedSources.has(tabId)) {
        const prevStore = resolveCandidateStore({
          tabId: previousTabId,
          cookieStoreId: tabCookieStores.get(previousTabId) ?? null,
        });
        if (prevStore) {
          capturedSources.set(tabId, prevStore, capturedSourceTtlMs);
        }
      }
    }

    const captured = isInheritModeEnabled() ? capturedSources.get(tabId) : null;
    const knownStore = captured ?? tabCookieStores.get(tabId) ?? null;

    const existing = windowActive.get(windowId);
    let nextPrevious =
      existing?.active && existing.active.tabId !== tabId
        ? existing.active
        : (existing?.previous ?? null);

    if (
      !nextPrevious &&
      typeof previousTabId === "number" &&
      previousTabId !== tabId &&
      tabCookieStores.has(previousTabId)
    ) {
      nextPrevious = {
        tabId: previousTabId,
        cookieStoreId: tabCookieStores.get(previousTabId),
      };
    }

    windowActive.set(windowId, {
      active: { tabId, cookieStoreId: knownStore },
      previous: nextPrevious,
    });

    if (knownStore !== null) {
      void persistWindowActive();
    } else {
      void fetchAndFillActiveStore(tabId, windowId);
    }
  }

  function clearCapturedSource(tabId) {
    if (typeof tabId !== "number") {
      return;
    }
    capturedSources.delete(tabId);
    pendingPlaceholders.delete(tabId);
    const fallbackStore = tabCookieStores.get(tabId) ?? DEFAULT_COOKIE_STORE_ID;
    let changed = false;
    for (const entry of windowActive.values()) {
      if (entry.active?.tabId === tabId && entry.active.cookieStoreId !== fallbackStore) {
        entry.active.cookieStoreId = fallbackStore;
        changed = true;
      }
      if (
        entry.previous?.tabId === tabId &&
        entry.previous.cookieStoreId !== fallbackStore
      ) {
        entry.previous.cookieStoreId = fallbackStore;
        changed = true;
      }
    }
    if (changed) {
      void persistWindowActive();
    }
  }

  function handleTabUpdated(tabId, _changeInfo, updatedTab) {
    if (!updatedTab || typeof tabId !== "number" || updatedTab.incognito === true) {
      return;
    }
    if (
      typeof updatedTab.cookieStoreId === "string" &&
      updatedTab.cookieStoreId.length > 0
    ) {
      tabCookieStores.set(tabId, updatedTab.cookieStoreId);
    }
    if (
      (capturedSources.has(tabId) || pendingPlaceholders.has(tabId)) &&
      (classifyTabUrl(getEffectiveTabUrl(updatedTab)) === "other" ||
        isOwnPickerTab(browserApi?.runtime, updatedTab))
    ) {
      clearCapturedSource(tabId);
    }
  }

  function handleTabRemoved(tabId) {
    tabCookieStores.delete(tabId);
    capturedSources.delete(tabId);
    pendingPlaceholders.delete(tabId);
    previousTabIds.delete(tabId);
  }

  function handleWindowRemoved(windowId) {
    if (typeof windowId !== "number") {
      return;
    }
    windowActive.delete(windowId);
    seenLiveActivationWindows.delete(windowId);
    void persistWindowActive();
  }

  async function resolveFromCandidate(candidate) {
    const direct = resolveCandidateStore(candidate);
    if (direct) {
      return direct;
    }
    if (
      candidate &&
      typeof candidate.tabId === "number" &&
      typeof browserApi?.tabs?.get === "function"
    ) {
      try {
        const fetched = await browserApi.tabs.get(candidate.tabId);
        if (fetched && fetched.incognito !== true) {
          const store = normalizeStoreKey(fetched.cookieStoreId);
          if (store) {
            tabCookieStores.set(candidate.tabId, store);
            return store;
          }
        }
      } catch {
        // Tab no longer exists
      }
    }
    return null;
  }

  async function resolveSourceCookieStoreId(tab, parentWindow) {
    if (!tab || typeof tab.id !== "number") {
      return null;
    }

    const captured = normalizeStoreKey(capturedSources.get(tab.id));
    if (captured) {
      return captured;
    }

    const prevId = previousTabIds.get(tab.id);
    if (typeof prevId === "number") {
      const fromPrev = await resolveFromCandidate({
        tabId: prevId,
        cookieStoreId: null,
      });
      if (fromPrev) {
        return fromPrev;
      }
    }

    if (!windowActive.has(tab.windowId)) {
      await hydrateFromSession();
    }
    const entry = windowActive.get(tab.windowId);
    if (entry?.active && entry.active.tabId !== tab.id) {
      const fromActive = await resolveFromCandidate(entry.active);
      if (fromActive) {
        return fromActive;
      }
    }
    if (entry?.previous && entry.previous.tabId !== tab.id) {
      const fromPrevious = await resolveFromCandidate(entry.previous);
      if (fromPrevious) {
        return fromPrevious;
      }
    }

    const candidates = Array.isArray(parentWindow?.tabs)
      ? parentWindow.tabs.filter(
          (t) =>
            t &&
            t.id !== tab.id &&
            t.incognito !== true &&
            !isOwnPickerTab(browserApi?.runtime, t)
        )
      : [];

    const activeFallback = candidates.find((t) => t.active === true);
    if (activeFallback) {
      return normalizeStoreKey(activeFallback.cookieStoreId);
    }

    let latestTab = null;
    let latestAccessed = -Infinity;
    for (const candidate of candidates) {
      if (
        typeof candidate.lastAccessed === "number" &&
        Number.isFinite(candidate.lastAccessed) &&
        candidate.lastAccessed > latestAccessed
      ) {
        latestAccessed = candidate.lastAccessed;
        latestTab = candidate;
      }
    }
    return normalizeStoreKey(latestTab?.cookieStoreId);
  }

  function destroy() {
    windowActive.clear();
    tabCookieStores.clear();
    capturedSources.clear();
    pendingPlaceholders.clear();
    previousTabIds.clear();
    seenLiveActivationWindows.clear();
  }

  return {
    init,
    handleTabCreated,
    handleTabActivated,
    handleTabUpdated,
    clearCapturedSource,
    handleTabRemoved,
    handleWindowRemoved,
    resolveSourceCookieStoreId,
    destroy,
  };
}
