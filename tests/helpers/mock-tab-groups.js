import { createEventEmitter } from "./event-emitter.js";

export function createStatefulTabsMock(initial = {}) {
  let nextTabId = 200;
  let nextGroupId = 500;

  const tabsMap = new Map();
  const groupsMap = new Map();
  const windowsMap = new Map();
  const sessionStore = structuredClone(initial.sessionStorage ?? {});

  for (const w of initial.windows ?? [{ id: 10, type: "normal", incognito: false }]) {
    windowsMap.set(w.id, { ...w });
  }
  for (const g of initial.groups ?? []) {
    groupsMap.set(g.id, { collapsed: false, title: "", color: "grey", ...g });
  }
  for (const t of initial.tabs ?? []) {
    tabsMap.set(t.id, {
      groupId: -1,
      pinned: false,
      incognito: false,
      url: "https://example.com",
      cookieStoreId: "firefox-default",
      ...t,
    });
  }

  let containers = initial.containers ?? [
    { cookieStoreId: "firefox-container-1", name: "Personal", color: "blue" },
    { cookieStoreId: "firefox-container-2", name: "Work", color: "orange" },
    {
      cookieStoreId: "firefox-container-3",
      name: "Banking",
      color: "turquoise",
    },
  ];

  const tabsOnUpdated = createEventEmitter();
  const tabsOnRemoved = createEventEmitter();
  const tabGroupsOnRemoved = createEventEmitter();

  function getWindowTabsSorted(windowId) {
    return [...tabsMap.values()]
      .filter((t) => t.windowId === windowId)
      .sort((a, b) => a.index - b.index);
  }

  function reindexWindow(_windowId, orderedTabs) {
    orderedTabs.forEach((tab, idx) => {
      tab.index = idx;
    });
  }

  function pruneEmptyGroups(windowId) {
    const winTabs = getWindowTabsSorted(windowId);
    const activeGroupIds = new Set(
      winTabs.map((t) => t.groupId).filter((id) => id !== -1)
    );
    for (const [gId, g] of [...groupsMap.entries()]) {
      if (g.windowId === windowId && !activeGroupIds.has(gId)) {
        groupsMap.delete(gId);
      }
    }
  }

  const browserApi = {
    runtime: {
      getURL: (p) => `moz-extension://ext-id/${p}`,
    },
    contextualIdentities: {
      async query() {
        return containers.map((c) => ({ ...c }));
      },
    },
    windows: {
      async get(windowId) {
        const w = windowsMap.get(windowId);
        if (!w) throw new Error(`No window ${windowId}`);
        return { ...w };
      },
      async getAll({ windowTypes } = {}) {
        return [...windowsMap.values()]
          .filter((w) => !windowTypes || windowTypes.includes(w.type))
          .map((w) => ({ ...w }));
      },
    },
    tabs: {
      onUpdated: tabsOnUpdated,
      onRemoved: tabsOnRemoved,
      async query(filter = {}) {
        return [...tabsMap.values()]
          .filter((t) =>
            typeof filter.windowId === "number" ? t.windowId === filter.windowId : true
          )
          .sort((a, b) => a.index - b.index)
          .map((t) => ({ ...t }));
      },
      async get(tabId) {
        const t = tabsMap.get(tabId);
        if (!t) throw new Error(`No tab ${tabId}`);
        return { ...t };
      },
      async move(tabId, { index }) {
        const tab = tabsMap.get(tabId);
        if (!tab) throw new Error(`No tab ${tabId}`);
        const winTabs = getWindowTabsSorted(tab.windowId).filter((t) => t.id !== tabId);
        winTabs.splice(index, 0, tab);
        reindexWindow(tab.windowId, winTabs);
        return { ...tab };
      },
      async group({ groupId, createProperties, tabIds }) {
        const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
        const firstTab = tabsMap.get(ids[0]);
        const windowId = createProperties?.windowId ?? firstTab.windowId;
        let targetGroupId = groupId;
        if (typeof targetGroupId !== "number") {
          targetGroupId = nextGroupId++;
          groupsMap.set(targetGroupId, {
            id: targetGroupId,
            windowId,
            title: "",
            color: "grey",
            collapsed: false,
          });
        }

        const winTabs = getWindowTabsSorted(windowId);
        const movingSet = new Set(ids);
        const existingGroupTabs = winTabs.filter(
          (t) => t.groupId === targetGroupId && !movingSet.has(t.id)
        );
        const movingTabs = winTabs.filter((t) => movingSet.has(t.id));
        const remaining = winTabs.filter((t) => !movingSet.has(t.id));

        for (const t of movingTabs) {
          t.groupId = targetGroupId;
        }

        let insertAt;
        if (existingGroupTabs.length > 0) {
          const lastExisting = existingGroupTabs[existingGroupTabs.length - 1];
          insertAt = remaining.indexOf(lastExisting) + 1;
        } else {
          insertAt = Math.min(...movingTabs.map((t) => winTabs.indexOf(t)));
        }

        remaining.splice(insertAt, 0, ...movingTabs);
        reindexWindow(windowId, remaining);
        pruneEmptyGroups(windowId);

        for (const t of movingTabs) {
          await tabsOnUpdated.emit(t.id, { groupId: targetGroupId }, { ...t });
        }
        return targetGroupId;
      },
      async ungroup(tabIds) {
        const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
        const windowsAffected = new Set();
        for (const id of ids) {
          const t = tabsMap.get(id);
          if (!t) continue;
          t.groupId = -1;
          windowsAffected.add(t.windowId);
          await tabsOnUpdated.emit(id, { groupId: -1 }, { ...t });
        }
        for (const winId of windowsAffected) {
          pruneEmptyGroups(winId);
        }
      },
    },
    tabGroups: {
      onRemoved: tabGroupsOnRemoved,
      async query(filter = {}) {
        return [...groupsMap.values()]
          .filter((g) =>
            typeof filter.windowId === "number" ? g.windowId === filter.windowId : true
          )
          .map((g) => ({ ...g }));
      },
      async update(groupId, props) {
        const g = groupsMap.get(groupId);
        if (!g) throw new Error(`No group ${groupId}`);
        Object.assign(g, props);
        return { ...g };
      },
      async move(groupId, { index }) {
        const g = groupsMap.get(groupId);
        if (!g) throw new Error(`No group ${groupId}`);
        const winTabs = getWindowTabsSorted(g.windowId);
        const groupTabs = winTabs.filter((t) => t.groupId === groupId);
        const remaining = winTabs.filter((t) => t.groupId !== groupId);
        remaining.splice(index, 0, ...groupTabs);
        reindexWindow(g.windowId, remaining);
        return { ...g };
      },
    },
    storage: {
      session: {
        async get(key) {
          if (typeof key === "string") {
            return key in sessionStore
              ? { [key]: structuredClone(sessionStore[key]) }
              : {};
          }
          return structuredClone(sessionStore);
        },
        async set(obj) {
          Object.assign(sessionStore, structuredClone(obj));
        },
      },
    },
  };

  return {
    browserApi,
    tabsMap,
    groupsMap,
    windowsMap,
    sessionStore,
    setContainers(next) {
      containers = next;
    },
    getWindowLayout(windowId = 10) {
      return getWindowTabsSorted(windowId).map((t) => ({
        id: t.id,
        pinned: t.pinned,
        cookieStoreId: t.cookieStoreId,
        groupId: t.groupId,
        groupTitle: t.groupId === -1 ? null : (groupsMap.get(t.groupId)?.title ?? null),
        groupColor: t.groupId === -1 ? null : (groupsMap.get(t.groupId)?.color ?? null),
      }));
    },
    async createTab(props) {
      const id = nextTabId++;
      const windowId = props.windowId ?? 10;
      const winTabs = getWindowTabsSorted(windowId);
      const index = props.index ?? winTabs.length;
      const tab = {
        id,
        windowId,
        index,
        url: props.url ?? "https://example.com",
        cookieStoreId: props.cookieStoreId ?? "firefox-default",
        pinned: props.pinned ?? false,
        incognito: props.incognito ?? false,
        groupId: props.groupId ?? -1,
      };
      winTabs.splice(index, 0, tab);
      reindexWindow(windowId, winTabs);
      tabsMap.set(id, tab);
      return { ...tab };
    },
    async userMoveTabToGroup(tabId, targetGroupId) {
      if (targetGroupId === -1) {
        await browserApi.tabs.ungroup([tabId]);
      } else {
        await browserApi.tabs.group({
          groupId: targetGroupId,
          tabIds: [tabId],
        });
      }
    },
    async userCloseTab(tabId) {
      const tab = tabsMap.get(tabId);
      tabsMap.delete(tabId);
      const winTabs = getWindowTabsSorted(tab.windowId);
      reindexWindow(tab.windowId, winTabs);
      pruneEmptyGroups(tab.windowId);
      await tabsOnRemoved.emit(tabId, {
        windowId: tab.windowId,
        isWindowClosing: false,
      });
    },
  };
}

export function attachTabGroupsToMock(mock) {
  let nextGroupId = 900;
  const groupsMap = new Map();
  const sessionStore = {};
  const tabsOnAttached = createEventEmitter();
  const tabsOnDetached = createEventEmitter();
  const tabGroupsOnRemoved = createEventEmitter();

  function getWinTabsSorted(windowId) {
    return [...mock.tabsMap.values()]
      .filter((t) => t.windowId === windowId)
      .sort((a, b) => a.index - b.index);
  }
  function reindex(tabs) {
    tabs.forEach((t, i) => {
      t.index = i;
    });
  }
  function pruneGroups(windowId) {
    const active = new Set(
      getWinTabsSorted(windowId)
        .map((t) => t.groupId)
        .filter((id) => typeof id === "number" && id !== -1)
    );
    for (const [id, g] of [...groupsMap.entries()]) {
      if (g.windowId === windowId && !active.has(id)) {
        groupsMap.delete(id);
      }
    }
  }

  for (const t of mock.tabsMap.values()) {
    if (t.groupId === undefined) t.groupId = -1;
  }

  const origCreate = mock.browser.tabs.create;
  mock.browser.tabs.create = async (props) => {
    const t = await origCreate(props);
    const live = mock.tabsMap.get(t.id);
    if (live && live.groupId === undefined) live.groupId = -1;
    return { groupId: -1, ...t };
  };

  mock.browser.windows.getAll = async ({ windowTypes } = {}) =>
    [...mock.windowsMap.values()]
      .filter((w) => !windowTypes || windowTypes.includes(w.type))
      .map((w) => ({ ...w }));

  mock.browser.tabs.onAttached = tabsOnAttached;
  mock.browser.tabs.onDetached = tabsOnDetached;
  mock.browser.tabs.move = async (tabId, { index }) => {
    const tab = mock.tabsMap.get(tabId);
    const remaining = getWinTabsSorted(tab.windowId).filter((t) => t.id !== tabId);
    remaining.splice(index, 0, tab);
    reindex(remaining);
    return { ...tab };
  };
  mock.browser.tabs.group = async ({ groupId, createProperties, tabIds }) => {
    const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
    const first = mock.tabsMap.get(ids[0]);
    const windowId = createProperties?.windowId ?? first.windowId;
    let targetGroupId = groupId;
    if (typeof targetGroupId !== "number") {
      targetGroupId = nextGroupId++;
      groupsMap.set(targetGroupId, {
        id: targetGroupId,
        windowId,
        title: "",
        color: "grey",
      });
    }
    const winTabs = getWinTabsSorted(windowId);
    const movingSet = new Set(ids);
    const existing = winTabs.filter(
      (t) => t.groupId === targetGroupId && !movingSet.has(t.id)
    );
    const moving = winTabs.filter((t) => movingSet.has(t.id));
    const remaining = winTabs.filter((t) => !movingSet.has(t.id));
    for (const t of moving) t.groupId = targetGroupId;
    const insertAt =
      existing.length > 0
        ? remaining.indexOf(existing[existing.length - 1]) + 1
        : Math.min(...moving.map((t) => winTabs.indexOf(t)));
    remaining.splice(insertAt, 0, ...moving);
    reindex(remaining);
    pruneGroups(windowId);
    for (const t of moving) {
      await mock.browser.tabs.onUpdated.emit(
        t.id,
        { groupId: targetGroupId },
        { ...t }
      );
    }
    return targetGroupId;
  };
  mock.browser.tabs.ungroup = async (tabIds) => {
    const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
    const affected = new Set();
    for (const id of ids) {
      const t = mock.tabsMap.get(id);
      if (!t) continue;
      t.groupId = -1;
      affected.add(t.windowId);
      await mock.browser.tabs.onUpdated.emit(id, { groupId: -1 }, { ...t });
    }
    for (const wId of affected) pruneGroups(wId);
  };
  mock.browser.tabGroups = {
    onRemoved: tabGroupsOnRemoved,
    async query(filter = {}) {
      return [...groupsMap.values()]
        .filter((g) =>
          typeof filter.windowId === "number" ? g.windowId === filter.windowId : true
        )
        .map((g) => ({ ...g }));
    },
    async update(groupId, props) {
      const g = groupsMap.get(groupId);
      Object.assign(g, props);
      return { ...g };
    },
    async move(groupId, { index }) {
      const g = groupsMap.get(groupId);
      const winTabs = getWinTabsSorted(g.windowId);
      const groupTabs = winTabs.filter((t) => t.groupId === groupId);
      const remaining = winTabs.filter((t) => t.groupId !== groupId);
      remaining.splice(index, 0, ...groupTabs);
      reindex(remaining);
      return { ...g };
    },
  };
  mock.browser.storage.session = {
    async get(key) {
      return key in sessionStore ? { [key]: structuredClone(sessionStore[key]) } : {};
    },
    async set(obj) {
      Object.assign(sessionStore, structuredClone(obj));
    },
  };
  return { groupsMap, getWinTabsSorted };
}
