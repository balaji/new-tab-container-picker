import { createEventEmitter } from "./event-emitter.js";

export function createSessionManager({
  initialRecentlyClosed = [],
  tabsMap,
  windowsMap,
  tabsOnCreated,
  tabsOnUpdated,
  webRequestListeners,
  nextIds,
}) {
  const recentlyClosed = initialRecentlyClosed.map((entry) => structuredClone(entry));
  const tabSessionValues = new Map();
  const closedSessionValues = new Map();
  const forgottenWindowsLog = [];
  const forgottenTabsLog = [];
  const sessionsOnChanged = createEventEmitter();

  const sessionsApi = {
    onChanged: sessionsOnChanged,
    async getRecentlyClosed() {
      return recentlyClosed.map((entry) => structuredClone(entry));
    },
    async setTabValue(tabId, key, value) {
      let store = tabSessionValues.get(tabId);
      if (!store) {
        store = new Map();
        tabSessionValues.set(tabId, store);
      }
      store.set(key, structuredClone(value));
    },
    async getTabValue(tabId, key) {
      return tabSessionValues.get(tabId)?.get(key);
    },
    async forgetClosedWindow(sessionId) {
      const idx = recentlyClosed.findIndex(
        (entry) => entry.window?.sessionId === sessionId
      );
      if (idx !== -1) {
        recentlyClosed.splice(idx, 1);
      }
      closedSessionValues.delete(sessionId);
      forgottenWindowsLog.push(sessionId);
      void sessionsOnChanged.emit();
    },
    async forgetClosedTab(windowId, sessionId) {
      const idx = recentlyClosed.findIndex(
        (entry) =>
          entry.tab?.windowId === windowId && entry.tab?.sessionId === sessionId
      );
      if (idx !== -1) {
        recentlyClosed.splice(idx, 1);
      }
      closedSessionValues.delete(sessionId);
      forgottenTabsLog.push({ windowId, sessionId });
      void sessionsOnChanged.emit();
    },
  };

  function recordRemovedTab(tab) {
    const savedValues = tabSessionValues.get(tab.id);
    tabSessionValues.delete(tab.id);
    if (tab.url && tab.url !== "about:newtab" && tab.url !== "about:blank") {
      const sessionId = `tab-sess-${nextIds.session++}`;
      if (savedValues && savedValues.size > 0) {
        closedSessionValues.set(sessionId, new Map(savedValues));
      }
      recentlyClosed.unshift({
        tab: {
          ...tab,
          sessionId,
        },
      });
    }
  }

  function recordRemovedWindow(win) {
    const winTabs = [];
    const winSavedValues = [];
    for (const [tId, t] of [...tabsMap.entries()]) {
      if (t.windowId === win.id) {
        winTabs.push({ ...t });
        winSavedValues.push(
          tabSessionValues.has(tId) ? new Map(tabSessionValues.get(tId)) : null
        );
        tabSessionValues.delete(tId);
        tabsMap.delete(tId);
      }
    }
    windowsMap.delete(win.id);
    const sessionId = `win-sess-${nextIds.session++}`;
    closedSessionValues.set(sessionId, winSavedValues);
    recentlyClosed.unshift({
      window: {
        ...win,
        sessionId,
        tabs: winTabs,
      },
    });
  }

  async function simulateClosedUserTab(
    browser,
    url = "https://example.com",
    windowId = 10
  ) {
    const tabSession = {
      tab: {
        windowId,
        sessionId: `tab-sess-${nextIds.session++}`,
        url,
      },
    };
    recentlyClosed.unshift(tabSession);
    if (browser.sessions) {
      await sessionsOnChanged.emit();
    }
    return structuredClone(tabSession);
  }

  async function simulateUndoCloseTab(
    browser,
    { emitSessionsChangedBeforeRequest = true } = {}
  ) {
    const idx = recentlyClosed.findIndex((entry) => entry.tab);
    if (idx === -1) {
      return null;
    }
    const [popped] = recentlyClosed.splice(idx, 1);
    const closedTab = popped.tab;
    const savedValues = closedSessionValues.get(closedTab.sessionId);
    closedSessionValues.delete(closedTab.sessionId);

    const id = nextIds.tab++;
    const restoredTab = {
      id,
      windowId: closedTab.windowId ?? 10,
      index: closedTab.index ?? 0,
      url: "about:blank",
      cookieStoreId: closedTab.cookieStoreId ?? "firefox-default",
      active: true,
      incognito: false,
      pinned: false,
    };
    tabsMap.set(id, restoredTab);
    if (savedValues && savedValues.size > 0) {
      tabSessionValues.set(id, new Map(savedValues));
    }
    await tabsOnCreated.emit({ ...restoredTab });
    if (emitSessionsChangedBeforeRequest && browser.sessions) {
      await sessionsOnChanged.emit();
    }
    const responses = [];
    for (const fn of [...webRequestListeners.keys()]) {
      responses.push(
        await fn({
          tabId: id,
          type: "main_frame",
          frameId: 0,
          method: "GET",
          url: closedTab.url,
          cookieStoreId: restoredTab.cookieStoreId,
        })
      );
    }
    if (!responses.some((r) => r?.cancel)) {
      restoredTab.url = closedTab.url;
      await tabsOnUpdated.emit(
        id,
        { url: closedTab.url, status: "complete" },
        { ...restoredTab }
      );
    }
    return { tab: { ...restoredTab }, responses };
  }

  async function simulateUndoCloseWindow(browser) {
    const idx = recentlyClosed.findIndex((entry) => entry.window);
    if (idx === -1) {
      return null;
    }
    const [popped] = recentlyClosed.splice(idx, 1);
    const closedWin = popped.window;
    const winSavedValues = closedSessionValues.get(closedWin.sessionId) ?? [];
    closedSessionValues.delete(closedWin.sessionId);

    windowsMap.set(closedWin.id, {
      id: closedWin.id,
      type: closedWin.type ?? "normal",
      focused: true,
    });
    if (browser.sessions) {
      await sessionsOnChanged.emit();
    }
    const restored = [];
    for (let i = 0; i < closedWin.tabs.length; i += 1) {
      const closedTab = closedWin.tabs[i];
      const id = nextIds.tab++;
      const tab = {
        id,
        windowId: closedWin.id,
        index: i,
        url: "about:blank",
        cookieStoreId: closedTab.cookieStoreId ?? "firefox-default",
        active: i === 0,
        incognito: false,
        pinned: false,
      };
      tabsMap.set(id, tab);
      if (winSavedValues[i]) {
        tabSessionValues.set(id, new Map(winSavedValues[i]));
      }
      await tabsOnCreated.emit({ ...tab });
      const responses = [];
      for (const fn of [...webRequestListeners.keys()]) {
        responses.push(
          await fn({
            tabId: id,
            type: "main_frame",
            frameId: 0,
            method: "GET",
            url: closedTab.url,
            cookieStoreId: tab.cookieStoreId,
          })
        );
      }
      restored.push({ tab: { ...tab }, responses });
    }
    return restored;
  }

  return {
    sessionsApi,
    sessionsOnChanged,
    recentlyClosed,
    forgottenWindowsLog,
    forgottenTabsLog,
    tabSessionValues,
    recordRemovedTab,
    recordRemovedWindow,
    simulateClosedUserTab,
    simulateUndoCloseTab,
    simulateUndoCloseWindow,
  };
}
