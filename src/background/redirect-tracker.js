import { getEffectiveTabUrl, normalizeRequestKey } from "../lib/tab-detection.js";

const SESSION_STORAGE_KEY = "externalLinkRedirects";
const MAX_REDIRECT_ENTRIES = 200;

/**
 * Ephemerally track HTTP(S) main-frame redirect chains (preRedirectUrl -> { tabId, finalUrl })
 * in `browser.storage.session` so redirected external links can match open tabs while
 * invalidating stale entries when tabs navigate away or close.
 * @param {object} browserApi
 * @param {{
 *   isEnabled?: () => boolean,
 *   maxEntries?: number,
 * }} [deps]
 */
export function createRedirectTracker(browserApi, deps = {}) {
  const isEnabled = deps.isEnabled ?? (() => false);
  const maxEntries = deps.maxEntries ?? MAX_REDIRECT_ENTRIES;

  /** @type {Map<string, { tabId: number, finalUrl: string }>} */
  const entriesBySource = new Map();
  /** @type {Map<number, Set<string>>} */
  const sourcesByTabId = new Map();
  /** @type {Map<number, { sources: Set<string>, currentTarget: string }>} */
  const pendingByTabId = new Map();

  let loadPromise = null;
  let loaded = false;

  function indexEntry(sourceUrl, tabId, finalUrl) {
    const previous = entriesBySource.get(sourceUrl);
    if (previous && previous.tabId !== tabId) {
      const prevSet = sourcesByTabId.get(previous.tabId);
      if (prevSet) {
        prevSet.delete(sourceUrl);
        if (prevSet.size === 0) {
          sourcesByTabId.delete(previous.tabId);
        }
      }
    }

    // Refresh insertion order for LRU eviction.
    entriesBySource.delete(sourceUrl);
    entriesBySource.set(sourceUrl, { tabId, finalUrl });

    let tabSources = sourcesByTabId.get(tabId);
    if (!tabSources) {
      tabSources = new Set();
      sourcesByTabId.set(tabId, tabSources);
    }
    tabSources.add(sourceUrl);

    while (entriesBySource.size > maxEntries) {
      const oldestKey = entriesBySource.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      deleteSourceEntry(oldestKey);
    }
  }

  function deleteSourceEntry(sourceUrl) {
    const existing = entriesBySource.get(sourceUrl);
    if (!existing) {
      return false;
    }
    entriesBySource.delete(sourceUrl);
    const tabSources = sourcesByTabId.get(existing.tabId);
    if (tabSources) {
      tabSources.delete(sourceUrl);
      if (tabSources.size === 0) {
        sourcesByTabId.delete(existing.tabId);
      }
    }
    return true;
  }

  function deleteTabEntries(tabId) {
    const tabSources = sourcesByTabId.get(tabId);
    if (!tabSources) {
      return false;
    }
    for (const sourceUrl of tabSources) {
      entriesBySource.delete(sourceUrl);
    }
    sourcesByTabId.delete(tabId);
    return true;
  }

  async function persist() {
    const sessionApi = browserApi.storage?.session;
    if (typeof sessionApi?.set !== "function") {
      return;
    }
    const serialized = {};
    for (const [sourceUrl, record] of entriesBySource) {
      serialized[sourceUrl] = record;
    }
    try {
      await sessionApi.set({ [SESSION_STORAGE_KEY]: serialized });
    } catch {
      // Ignore transient storage errors; in-memory state remains authoritative
    }
  }

  async function ensureLoaded() {
    if (loaded) {
      return;
    }
    if (loadPromise) {
      await loadPromise;
      return;
    }

    loadPromise = (async () => {
      const sessionApi = browserApi.storage?.session;
      if (typeof sessionApi?.get === "function") {
        try {
          const result = await sessionApi.get(SESSION_STORAGE_KEY);
          const raw = result?.[SESSION_STORAGE_KEY];
          if (raw && typeof raw === "object") {
            for (const [sourceUrl, record] of Object.entries(raw)) {
              if (
                record &&
                typeof record.tabId === "number" &&
                typeof record.finalUrl === "string"
              ) {
                indexEntry(sourceUrl, record.tabId, record.finalUrl);
              }
            }
          }
        } catch {
          // Ignore storage read errors
        }
      }
      loaded = true;
    })();

    try {
      await loadPromise;
    } finally {
      loadPromise = null;
    }
  }

  function commitPendingChain(tabId, finalUrl) {
    const pending = pendingByTabId.get(tabId);
    if (!pending) {
      return false;
    }
    pendingByTabId.delete(tabId);
    let changed = deleteTabEntries(tabId);
    for (const sourceUrl of pending.sources) {
      if (sourceUrl !== finalUrl) {
        indexEntry(sourceUrl, tabId, finalUrl);
        changed = true;
      }
    }
    return changed;
  }

  function handleBeforeRedirect(details) {
    if (!isEnabled()) {
      return;
    }
    if (
      !details ||
      typeof details.tabId !== "number" ||
      details.tabId < 0 ||
      details.type !== "main_frame" ||
      details.incognito === true
    ) {
      return;
    }
    if (typeof details.frameId === "number" && details.frameId !== 0) {
      return;
    }

    const fromUrl = normalizeRequestKey(details.url);
    const toUrl = normalizeRequestKey(details.redirectUrl);
    if (!fromUrl || !toUrl || fromUrl === toUrl) {
      return;
    }

    let pending = pendingByTabId.get(details.tabId);
    if (!pending) {
      pending = { sources: new Set(), currentTarget: toUrl };
      pendingByTabId.set(details.tabId, pending);
    }
    pending.sources.add(fromUrl);
    pending.currentTarget = toUrl;
  }

  async function handleTabUpdated(tabId, changeInfo, tab) {
    if (typeof tabId !== "number") {
      return;
    }

    const nextRawUrl =
      changeInfo?.url !== undefined ? changeInfo.url : getEffectiveTabUrl(tab);
    const nextUrl = normalizeRequestKey(nextRawUrl);
    const pending = pendingByTabId.get(tabId);

    if (pending) {
      if (nextUrl && nextUrl === pending.currentTarget) {
        await ensureLoaded();
        if (commitPendingChain(tabId, nextUrl)) {
          await persist();
        }
        return;
      }
      if (changeInfo?.url !== undefined && nextUrl && !pending.sources.has(nextUrl)) {
        pendingByTabId.delete(tabId);
      }
    }

    if (changeInfo?.url !== undefined && sourcesByTabId.has(tabId)) {
      await ensureLoaded();
      const tabSources = sourcesByTabId.get(tabId);
      const firstSource = tabSources?.values().next().value;
      const recordedFinalUrl = firstSource
        ? entriesBySource.get(firstSource)?.finalUrl
        : null;
      if (!nextUrl || nextUrl !== recordedFinalUrl) {
        if (deleteTabEntries(tabId)) {
          await persist();
        }
      }
    }
  }

  async function handleTabRemoved(tabId) {
    pendingByTabId.delete(tabId);
    await ensureLoaded();
    if (deleteTabEntries(tabId)) {
      await persist();
    }
  }

  async function resolveRedirectTarget(rawUrl) {
    const key = normalizeRequestKey(rawUrl);
    if (!key) {
      return null;
    }
    await ensureLoaded();
    const record = entriesBySource.get(key);
    return record ? { tabId: record.tabId, finalUrl: record.finalUrl } : null;
  }

  async function invalidateSource(rawUrl) {
    const key = normalizeRequestKey(rawUrl);
    if (!key) {
      return;
    }
    await ensureLoaded();
    if (deleteSourceEntry(key)) {
      await persist();
    }
  }

  async function clearAll() {
    pendingByTabId.clear();
    entriesBySource.clear();
    sourcesByTabId.clear();
    loaded = true;
    const sessionApi = browserApi.storage?.session;
    if (typeof sessionApi?.remove === "function") {
      try {
        await sessionApi.remove(SESSION_STORAGE_KEY);
      } catch {
        // Ignore storage clear errors
      }
    }
  }

  return {
    handleBeforeRedirect,
    handleTabUpdated,
    handleTabRemoved,
    resolveRedirectTarget,
    invalidateSource,
    clearAll,
    destroy: clearAll,
  };
}
