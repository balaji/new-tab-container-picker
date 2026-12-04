import { getEffectiveTabUrl, normalizeRequestKey } from "../lib/tab-detection.js";

function getUrlHash(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) {
    return "";
  }
  try {
    return new URL(rawUrl).hash || "";
  } catch {
    return "";
  }
}

function buildUpdatedTabUrl(matchedUrl, incomingUrl, isDirectMatch) {
  const matchedHash = getUrlHash(matchedUrl);
  const incomingHash = getUrlHash(incomingUrl);
  if (incomingHash === matchedHash) {
    return null;
  }
  if (isDirectMatch) {
    return incomingUrl;
  }
  if (!incomingHash) {
    return null;
  }
  try {
    const nextUrl = new URL(matchedUrl);
    nextUrl.hash = incomingHash;
    return nextUrl.href;
  } catch {
    return null;
  }
}

/**
 * Find and focus an already-open normal non-incognito tab matching an incoming
 * external link URL (directly or via recorded redirects).
 * @param {{
 *   browserApi: object,
 *   redirectTracker?: {
 *     resolveRedirectTarget: (url: string) => Promise<{ tabId: number, finalUrl: string } | null>,
 *     invalidateSource: (url: string) => Promise<void>,
 *   },
 * }} deps
 */
export function createExistingTabMatcher({ browserApi, redirectTracker }) {
  async function getNormalWindowIds() {
    if (typeof browserApi.windows?.getAll !== "function") {
      return null;
    }
    try {
      const windows = await browserApi.windows.getAll({ windowTypes: ["normal"] });
      return new Set(
        windows
          .filter((win) => win && win.incognito !== true && typeof win.id === "number")
          .map((win) => win.id)
      );
    } catch {
      return null;
    }
  }

  function isEligibleMatch(tab, excludeTabId, normalWindowIds) {
    if (!tab || typeof tab.id !== "number" || tab.id === excludeTabId) {
      return false;
    }
    if (tab.incognito === true) {
      return false;
    }
    if (normalWindowIds && !normalWindowIds.has(tab.windowId)) {
      return false;
    }
    return true;
  }

  async function findMatchingTab({ excludeTabId, targetUrl, sourceWindowId }) {
    const targetKey = normalizeRequestKey(targetUrl);
    if (!targetKey || typeof browserApi.tabs?.query !== "function") {
      return null;
    }

    const [normalWindowIds, allTabs] = await Promise.all([
      getNormalWindowIds(),
      browserApi.tabs.query({}).catch(() => []),
    ]);

    const directMatches = allTabs.filter(
      (tab) =>
        isEligibleMatch(tab, excludeTabId, normalWindowIds) &&
        normalizeRequestKey(getEffectiveTabUrl(tab)) === targetKey
    );

    if (directMatches.length > 0) {
      directMatches.sort((a, b) => {
        const accessedDiff = (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
        if (accessedDiff !== 0) {
          return accessedDiff;
        }
        const aInSource = a.windowId === sourceWindowId ? 1 : 0;
        const bInSource = b.windowId === sourceWindowId ? 1 : 0;
        if (aInSource !== bInSource) {
          return bInSource - aInSource;
        }
        return a.id - b.id;
      });
      return { tab: directMatches[0], isDirectMatch: true };
    }

    if (!redirectTracker) {
      return null;
    }

    const redirect = await redirectTracker.resolveRedirectTarget(targetUrl);
    if (!redirect || redirect.tabId === excludeTabId) {
      return null;
    }

    try {
      const tab = await browserApi.tabs.get(redirect.tabId);
      const currentKey = normalizeRequestKey(getEffectiveTabUrl(tab));
      if (
        isEligibleMatch(tab, excludeTabId, normalWindowIds) &&
        currentKey === redirect.finalUrl
      ) {
        return { tab, isDirectMatch: false };
      }
    } catch {
      // Tab no longer exists
    }

    await redirectTracker.invalidateSource(targetUrl);
    return null;
  }

  async function focusMatchedTab({ matchedTab, isDirectMatch, incomingUrl }) {
    const matchedUrl = getEffectiveTabUrl(matchedTab);
    const updatedUrl = buildUpdatedTabUrl(matchedUrl, incomingUrl, isDirectMatch);
    const updateProps = updatedUrl
      ? { active: true, url: updatedUrl }
      : { active: true };

    await browserApi.tabs.update(matchedTab.id, updateProps);
    if (
      typeof matchedTab.windowId === "number" &&
      typeof browserApi.windows?.update === "function"
    ) {
      await browserApi.windows.update(matchedTab.windowId, { focused: true });
    }
  }

  return {
    findMatchingTab,
    focusMatchedTab,
  };
}
