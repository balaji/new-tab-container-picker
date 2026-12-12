import { createEventEmitter } from "./event-emitter.js";
import { createSessionManager } from "./mock-sessions.js";

export function createMockBrowser(initial = {}) {
  const nextIds = { tab: 100, session: 1 };

  const tabsMap = new Map();
  const windowsMap = new Map();

  const initialTabs = initial.tabs ?? [
    {
      id: 1,
      windowId: 10,
      index: 0,
      url: "https://mozilla.org",
      cookieStoreId: "firefox-default",
      active: true,
      incognito: false,
      pinned: false,
    },
  ];
  for (const t of initialTabs) {
    tabsMap.set(t.id, { ...t });
  }

  const initialWindows = initial.windows ?? [
    {
      id: 10,
      type: "normal",
      focused: true,
      left: 100,
      top: 50,
      width: 1200,
      height: 800,
    },
  ];
  for (const w of initialWindows) {
    windowsMap.set(w.id, { ...w });
  }

  const localStore = { ...(initial.localStorage ?? {}) };
  const sessionStore = { ...(initial.sessionStorage ?? {}) };
  const grantedPermissions = new Set(initial.permissions ?? ["tabs", "sessions"]);
  const grantedOrigins = new Set(initial.origins ?? []);

  const createdTabsLog = [];
  const updatedTabsLog = [];
  const removedTabsLog = [];
  const commandsUpdateLog = [];
  let commandShortcut = initial.shortcut ?? "Ctrl+Shift+U";

  const tabsOnCreated = createEventEmitter();
  const tabsOnActivated = createEventEmitter();
  const tabsOnUpdated = createEventEmitter();
  const tabsOnRemoved = createEventEmitter();
  const windowsOnRemoved = createEventEmitter();
  const permissionsOnAdded = createEventEmitter();
  const permissionsOnRemoved = createEventEmitter();
  const storageOnChanged = createEventEmitter();
  const runtimeOnInstalled = createEventEmitter();
  const runtimeOnStartup = createEventEmitter();
  const runtimeOnMessage = createEventEmitter();
  const webRequestListeners = new Map();
  const webRequestRedirectListeners = new Map();

  const webRequestApi = {
    onBeforeRequest: {
      addListener(fn, filter, extraInfoSpec) {
        webRequestListeners.set(fn, { filter, extraInfoSpec });
      },
      removeListener(fn) {
        webRequestListeners.delete(fn);
      },
      hasListener(fn) {
        return webRequestListeners.has(fn);
      },
    },
    onBeforeRedirect: {
      addListener(fn, filter) {
        webRequestRedirectListeners.set(fn, { filter });
      },
      removeListener(fn) {
        webRequestRedirectListeners.delete(fn);
      },
      hasListener(fn) {
        return webRequestRedirectListeners.has(fn);
      },
    },
  };

  let containersMode = initial.containersMode ?? "enabled";
  const containersList = initial.containers ?? [
    {
      cookieStoreId: "firefox-container-1",
      name: "Personal",
      color: "blue",
      colorCode: "#37adff",
      icon: "fingerprint",
      iconUrl: "resource://usercontext-content/fingerprint.svg",
    },
    {
      cookieStoreId: "firefox-container-2",
      name: "Work",
      color: "orange",
      colorCode: "#ff9f00",
      icon: "briefcase",
      iconUrl: "resource://usercontext-content/briefcase.svg",
    },
  ];

  const sessions = createSessionManager({
    initialRecentlyClosed: initial.recentlyClosed ?? [],
    tabsMap,
    windowsMap,
    tabsOnCreated,
    tabsOnUpdated,
    webRequestListeners,
    nextIds,
  });

  function deactivateOtherWindowTabs(windowId, activeTabId) {
    let previousTabId;
    for (const t of tabsMap.values()) {
      if (t.windowId === windowId && t.id !== activeTabId && t.active) {
        previousTabId = t.id;
        t.active = false;
      }
    }
    return previousTabId;
  }

  const browser = {
    tabs: {
      onCreated: tabsOnCreated,
      onActivated: tabsOnActivated,
      onUpdated: tabsOnUpdated,
      onRemoved: tabsOnRemoved,
      async query(queryInfo = {}) {
        return [...tabsMap.values()]
          .filter((t) => {
            if (queryInfo?.active !== undefined && t.active !== queryInfo.active) {
              return false;
            }
            if (
              queryInfo?.windowId !== undefined &&
              t.windowId !== queryInfo.windowId
            ) {
              return false;
            }
            return true;
          })
          .map((t) => ({ ...t }));
      },
      async get(tabId) {
        const tab = tabsMap.get(tabId);
        if (!tab) throw new Error(`No tab ${tabId}`);
        return { ...tab };
      },
      async create(props) {
        const id = nextIds.tab++;
        const windowId = props.windowId ?? 10;
        const existingInWin = [...tabsMap.values()].filter(
          (t) => t.windowId === windowId
        );
        const tab = {
          id,
          windowId,
          index: props.index ?? existingInWin.length,
          url: props.url ?? "about:newtab",
          cookieStoreId: props.cookieStoreId ?? "firefox-default",
          active: props.active ?? true,
          incognito: false,
          pinned: false,
          openerTabId: props.openerTabId,
        };
        const previousTabId = tab.active
          ? deactivateOtherWindowTabs(windowId, id)
          : undefined;
        tabsMap.set(id, tab);
        createdTabsLog.push({ props: { ...props }, tab: { ...tab } });
        await tabsOnCreated.emit({ ...tab });
        if (tab.active) {
          await tabsOnActivated.emit({
            tabId: id,
            previousTabId,
            windowId,
          });
        }
        return { ...tab };
      },
      async update(tabId, props) {
        const tab = tabsMap.get(tabId);
        if (!tab) throw new Error(`No tab ${tabId}`);
        Object.assign(tab, props);
        updatedTabsLog.push({ tabId, props: { ...props }, tab: { ...tab } });
        await tabsOnUpdated.emit(tabId, { ...props }, { ...tab });
        return { ...tab };
      },
      async remove(tabId) {
        const tab = tabsMap.get(tabId);
        if (!tab) throw new Error(`No tab ${tabId}`);
        tabsMap.delete(tabId);
        removedTabsLog.push(tabId);
        sessions.recordRemovedTab(tab);
        await tabsOnRemoved.emit(tabId);
        if (browser.sessions) {
          await sessions.sessionsOnChanged.emit();
        }
      },
    },
    windows: {
      onRemoved: windowsOnRemoved,
      async get(windowId, opts = {}) {
        const win = windowsMap.get(windowId);
        if (!win) throw new Error(`No window ${windowId}`);
        const copy = { ...win };
        if (opts.populate) {
          copy.tabs = [...tabsMap.values()]
            .filter((t) => t.windowId === windowId)
            .map((t) => ({ ...t }));
        }
        return copy;
      },
      async getAll(opts = {}) {
        const types = opts.windowTypes;
        return [...windowsMap.values()]
          .filter((w) => !types || types.includes(w.type))
          .map((w) => ({ ...w }));
      },
      async update(windowId, props) {
        const win = windowsMap.get(windowId);
        if (!win) throw new Error(`No window ${windowId}`);
        Object.assign(win, props);
        return { ...win };
      },
      async remove(windowId) {
        const win = windowsMap.get(windowId);
        if (!win) throw new Error(`No window ${windowId}`);
        sessions.recordRemovedWindow(win);
        await windowsOnRemoved.emit(windowId);
        if (browser.sessions) {
          await sessions.sessionsOnChanged.emit();
        }
      },
    },
    contextualIdentities: {
      async query() {
        if (containersMode === "disabled-throw") {
          throw new Error("Contextual identities are disabled");
        }
        if (containersMode === "disabled-false") {
          return false;
        }
        if (containersMode === "empty") {
          return [];
        }
        return containersList.map((c) => ({ ...c }));
      },
    },
    storage: {
      onChanged: storageOnChanged,
      session: {
        async get(key) {
          if (typeof key === "string") {
            return key in sessionStore ? { [key]: sessionStore[key] } : {};
          }
          return { ...sessionStore };
        },
        async set(obj) {
          Object.assign(sessionStore, obj);
        },
        async remove(key) {
          delete sessionStore[key];
        },
      },
      local: {
        async get(key) {
          if (typeof key === "string") {
            return key in localStore ? { [key]: localStore[key] } : {};
          }
          if (Array.isArray(key)) {
            const out = {};
            for (const k of key) {
              if (k in localStore) out[k] = localStore[k];
            }
            return out;
          }
          if (key && typeof key === "object") {
            const out = {};
            for (const [k, fallback] of Object.entries(key)) {
              out[k] = k in localStore ? localStore[k] : fallback;
            }
            return out;
          }
          return { ...localStore };
        },
        async set(obj) {
          const changes = {};
          for (const [k, v] of Object.entries(obj)) {
            const hadKey = k in localStore;
            const oldValue = localStore[k];
            localStore[k] = v;
            if (!hadKey || oldValue !== v) {
              changes[k] = { oldValue, newValue: v };
            }
          }
          if (Object.keys(changes).length > 0) {
            await storageOnChanged.emit(changes, "local");
          }
        },
      },
    },
    permissions: {
      onAdded: permissionsOnAdded,
      onRemoved: permissionsOnRemoved,
      async contains({ permissions = [], origins = [] } = {}) {
        return (
          permissions.every((p) => grantedPermissions.has(p)) &&
          origins.every((o) => grantedOrigins.has(o))
        );
      },
    },
    commands: {
      async getAll() {
        return [{ name: "_execute_action", shortcut: commandShortcut }];
      },
      async update(details) {
        commandsUpdateLog.push(details);
        commandShortcut = details.shortcut;
      },
    },
    runtime: {
      onInstalled: runtimeOnInstalled,
      onStartup: runtimeOnStartup,
      onMessage: runtimeOnMessage,
      async sendMessage(message) {
        const results = await runtimeOnMessage.emit(message);
        return results[0];
      },
      getURL(path) {
        return `moz-extension://test-uuid/${path}`;
      },
    },
  };

  if (!initial.omitSessions) {
    browser.sessions = sessions.sessionsApi;
  }
  if (!initial.omitWebRequest) {
    browser.webRequest = webRequestApi;
  }

  return {
    browser,
    tabsMap,
    windowsMap,
    localStore,
    sessionStore,
    createdTabsLog,
    updatedTabsLog,
    removedTabsLog,
    recentlyClosed: sessions.recentlyClosed,
    forgottenWindowsLog: sessions.forgottenWindowsLog,
    forgottenTabsLog: sessions.forgottenTabsLog,
    commandsUpdateLog,
    webRequestListeners,
    tabSessionValues: sessions.tabSessionValues,
    getCommandShortcut: () => commandShortcut,
    setContainersMode(mode) {
      containersMode = mode;
    },
    async grantPermissions(perms, origins = []) {
      for (const p of perms) grantedPermissions.add(p);
      for (const o of origins) grantedOrigins.add(o);
      if (perms.includes("sessions")) {
        browser.sessions = sessions.sessionsApi;
      }
      if (perms.includes("webRequest")) {
        browser.webRequest = webRequestApi;
      }
      await permissionsOnAdded.emit({ permissions: perms, origins });
    },
    async revokePermissions(perms, origins = []) {
      for (const p of perms) grantedPermissions.delete(p);
      for (const o of origins) grantedOrigins.delete(o);
      await permissionsOnRemoved.emit({ permissions: perms, origins });
    },
    async simulateBeforeRequest(details) {
      const results = [];
      for (const fn of [...webRequestListeners.keys()]) {
        results.push(await fn(details));
      }
      return results;
    },
    simulateBeforeRedirect(details) {
      for (const fn of [...webRequestRedirectListeners.keys()]) {
        fn(details);
      }
    },
    async simulateNewTab(overrides = {}) {
      const id = nextIds.tab++;
      const windowId = overrides.windowId ?? 10;
      const existingInWin = [...tabsMap.values()].filter(
        (t) => t.windowId === windowId
      );
      const tab = {
        id,
        windowId,
        index: existingInWin.length,
        url: "about:newtab",
        cookieStoreId: "firefox-default",
        active: true,
        incognito: false,
        pinned: false,
        ...overrides,
      };
      const previousTabId = tab.active
        ? deactivateOtherWindowTabs(windowId, id)
        : undefined;
      tabsMap.set(id, tab);
      await tabsOnCreated.emit({ ...tab });
      if (tab.active) {
        await tabsOnActivated.emit({
          tabId: id,
          previousTabId,
          windowId,
        });
      }
      return { ...tab };
    },
    async simulateTabActivated(tabId) {
      const tab = tabsMap.get(tabId);
      if (!tab) throw new Error(`No tab ${tabId}`);
      const previousTabId = deactivateOtherWindowTabs(tab.windowId, tab.id);
      tab.active = true;
      await tabsOnActivated.emit({
        tabId: tab.id,
        previousTabId,
        windowId: tab.windowId,
      });
      return { ...tab };
    },
    async simulateTabUpdate(tabId, changeInfo) {
      const tab = tabsMap.get(tabId);
      if (tab) {
        Object.assign(tab, changeInfo);
      }
      await tabsOnUpdated.emit(tabId, changeInfo, tab ? { ...tab } : undefined);
    },
    simulateClosedUserTab: (url, windowId) =>
      sessions.simulateClosedUserTab(browser, url, windowId),
    simulateUndoCloseTab: (opts) => sessions.simulateUndoCloseTab(browser, opts),
    simulateUndoCloseWindow: () => sessions.simulateUndoCloseWindow(browser),
  };
}
