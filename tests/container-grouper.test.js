import test from "node:test";
import assert from "node:assert/strict";
import {
  SESSION_STORAGE_KEY,
  createContainerGrouper,
} from "../src/background/container-grouper.js";

function createEventEmitter() {
  const listeners = new Set();
  return {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    async emit(...args) {
      for (const fn of [...listeners]) {
        await fn(...args);
      }
    },
  };
}

function createStatefulTabsMock(initial = {}) {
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
    { cookieStoreId: "firefox-container-3", name: "Banking", color: "turquoise" },
  ];

  const tabsOnUpdated = createEventEmitter();
  const tabsOnRemoved = createEventEmitter();
  const tabGroupsOnRemoved = createEventEmitter();

  function getWindowTabsSorted(windowId) {
    return [...tabsMap.values()]
      .filter((t) => t.windowId === windowId)
      .sort((a, b) => a.index - b.index);
  }

  function reindexWindow(windowId, orderedTabs) {
    orderedTabs.forEach((tab, idx) => {
      tab.index = idx;
    });
  }

  function pruneEmptyGroups(windowId) {
    const winTabs = getWindowTabsSorted(windowId);
    const activeGroupIds = new Set(winTabs.map((t) => t.groupId).filter((id) => id !== -1));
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

        // Move grouped tabs contiguous with existing group tabs (or at first tab's position)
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
            return key in sessionStore ? { [key]: structuredClone(sessionStore[key]) } : {};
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
        groupTitle: t.groupId === -1 ? null : groupsMap.get(t.groupId)?.title ?? null,
        groupColor: t.groupId === -1 ? null : groupsMap.get(t.groupId)?.color ?? null,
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
        await browserApi.tabs.group({ groupId: targetGroupId, tabIds: [tabId] });
      }
    },
    async userCloseTab(tabId) {
      const tab = tabsMap.get(tabId);
      tabsMap.delete(tabId);
      const winTabs = getWindowTabsSorted(tab.windowId);
      reindexWindow(tab.windowId, winTabs);
      pruneEmptyGroups(tab.windowId);
      await tabsOnRemoved.emit(tabId, { windowId: tab.windowId, isWindowClosing: false });
    },
  };
}

test("organizeWindow orders [Pinned] -> [Container groups in Firefox container order] -> [Default] and preserves manual Default groups", async () => {
  const mock = createStatefulTabsMock({
    windows: [
      { id: 10, type: "normal", incognito: false },
      { id: 20, type: "normal", incognito: true },
      { id: 30, type: "popup", incognito: false },
    ],
    groups: [
      { id: 77, windowId: 10, title: "Reading List", color: "purple" },
    ],
    tabs: [
      { id: 1, windowId: 10, index: 0, pinned: true, cookieStoreId: "firefox-container-2" },
      { id: 2, windowId: 10, index: 1, cookieStoreId: "firefox-default", groupId: 77 },
      { id: 3, windowId: 10, index: 2, cookieStoreId: "firefox-container-3" },
      { id: 4, windowId: 10, index: 3, cookieStoreId: "firefox-container-1" },
      { id: 5, windowId: 10, index: 4, cookieStoreId: "firefox-default" },
      { id: 6, windowId: 10, index: 5, cookieStoreId: "firefox-container-2" },
      { id: 7, windowId: 20, index: 0, incognito: true, cookieStoreId: "firefox-default" },
      { id: 8, windowId: 30, index: 0, cookieStoreId: "firefox-container-1" },
    ],
  });

  const grouper = createContainerGrouper(mock.browserApi);
  await grouper.organizeAllWindows();

  const layout = mock.getWindowLayout(10);
  assert.deepEqual(
    layout.map((t) => ({ id: t.id, groupTitle: t.groupTitle, groupColor: t.groupColor })),
    [
      { id: 1, groupTitle: null, groupColor: null }, // Pinned stays untouched at index 0
      { id: 4, groupTitle: "⊞ Personal", groupColor: "blue" },
      { id: 6, groupTitle: "⊞ Work", groupColor: "orange" },
      { id: 3, groupTitle: "⊞ Banking", groupColor: "cyan" },
      { id: 2, groupTitle: "Reading List", groupColor: "purple" }, // User's manual Default group untouched
      { id: 5, groupTitle: null, groupColor: null },
    ]
  );

  // Popup and incognito windows remain untouched
  assert.equal(mock.tabsMap.get(7).groupId, -1);
  assert.equal(mock.tabsMap.get(8).groupId, -1);
});

test("handleTabCreated places new container tabs into matching groups, inserts new groups in order, and keeps Default tabs out", async () => {
  const mock = createStatefulTabsMock({
    tabs: [
      { id: 1, windowId: 10, index: 0, pinned: true, cookieStoreId: "firefox-default" },
      { id: 2, windowId: 10, index: 1, cookieStoreId: "firefox-container-1" }, // Personal
      { id: 3, windowId: 10, index: 2, cookieStoreId: "firefox-container-3" }, // Banking
      { id: 4, windowId: 10, index: 3, cookieStoreId: "firefox-default" },
    ],
  });

  const grouper = createContainerGrouper(mock.browserApi);
  await grouper.init();

  // First Work tab opens at end -> creates "⊞ Work" group between Personal and Banking!
  const workTab1 = await mock.createTab({ cookieStoreId: "firefox-container-2" });
  await grouper.handleTabCreated(workTab1);

  assert.deepEqual(
    mock.getWindowLayout(10).map((t) => [t.id, t.groupTitle]),
    [
      [1, null],
      [2, "⊞ Personal"],
      [workTab1.id, "⊞ Work"],
      [3, "⊞ Banking"],
      [4, null],
    ]
  );

  // Second Work tab opens at end -> joins existing Work group
  const workTab2 = await mock.createTab({ cookieStoreId: "firefox-container-2" });
  await grouper.handleTabCreated(workTab2);
  assert.equal(
    mock.tabsMap.get(workTab2.id).groupId,
    mock.tabsMap.get(workTab1.id).groupId
  );

  // New Default tab opened inside Work group -> ungrouped and moved to Default section
  const workGroupId = mock.tabsMap.get(workTab1.id).groupId;
  const defaultInsideWork = await mock.createTab({
    cookieStoreId: "firefox-default",
    index: 2,
    groupId: workGroupId,
  });
  await grouper.handleTabCreated(defaultInsideWork);

  const finalLayout = mock.getWindowLayout(10);
  assert.equal(mock.tabsMap.get(defaultInsideWork.id).groupId, -1);
  assert.ok(finalLayout.findIndex((t) => t.id === defaultInsideWork.id) >= 5);
  assert.equal(mock.groupsMap.get(workGroupId).title, "⊞ Work");

  // Own picker tab is ignored
  const pickerTab = await mock.createTab({
    cookieStoreId: "firefox-default",
    index: 2,
    url: "moz-extension://ext-id/src/picker/picker.html?mode=tab",
  });
  await grouper.handleTabCreated(pickerTab);
  assert.equal(mock.tabsMap.get(pickerTab.id).index, 2);
});

test("manual drags mark affected container groups with * and self-heal when moved back or closed", async () => {
  const mock = createStatefulTabsMock({
    tabs: [
      { id: 1, windowId: 10, index: 0, cookieStoreId: "firefox-container-1" }, // Personal
      { id: 2, windowId: 10, index: 1, cookieStoreId: "firefox-container-2" }, // Work
      { id: 3, windowId: 10, index: 2, cookieStoreId: "firefox-container-2" }, // Work
      { id: 4, windowId: 10, index: 3, cookieStoreId: "firefox-default" },
    ],
  });

  const grouper = createContainerGrouper(mock.browserApi);
  mock.browserApi.tabs.onUpdated.addListener((id, info, tab) =>
    grouper.handleTabUpdated(id, info, tab)
  );
  mock.browserApi.tabs.onRemoved.addListener((id, removeInfo) =>
    grouper.handleTabRemoved(id, removeInfo)
  );
  await grouper.init();

  const personalGroupId = mock.tabsMap.get(1).groupId;
  const workGroupId = mock.tabsMap.get(2).groupId;

  // User drags Work tab #3 into Personal group -> BOTH become ⊞ Personal* and ⊞ Work*
  await mock.userMoveTabToGroup(3, personalGroupId);
  assert.equal(mock.groupsMap.get(personalGroupId).title, "⊞ Personal*");
  assert.equal(mock.groupsMap.get(workGroupId).title, "⊞ Work*");

  // User drags Work tab #3 back into Work -> BOTH clear *
  await mock.userMoveTabToGroup(3, workGroupId);
  assert.equal(mock.groupsMap.get(personalGroupId).title, "⊞ Personal");
  assert.equal(mock.groupsMap.get(workGroupId).title, "⊞ Work");

  // User drags Default tab #4 into Work -> ⊞ Work*
  await mock.userMoveTabToGroup(4, workGroupId);
  assert.equal(mock.groupsMap.get(workGroupId).title, "⊞ Work*");

  // User closes stray Default tab #4 -> ⊞ Work* self-heals back to ⊞ Work
  await mock.userCloseTab(4);
  assert.equal(mock.groupsMap.get(workGroupId).title, "⊞ Work");

  // User drags Work tab #3 out to ungrouped -> ⊞ Work*
  await mock.userMoveTabToGroup(3, -1);
  assert.equal(mock.groupsMap.get(workGroupId).title, "⊞ Work*");

  // organizeWindow ("Regroup") cleanly restores Work and clears *
  await grouper.organizeWindow(10);
  assert.equal(mock.groupsMap.get(workGroupId).title, "⊞ Work");
  assert.equal(mock.tabsMap.get(3).groupId, workGroupId);
});

test("unpinning, cross-window attach/detach, container updates, ungroupAll, and MV3 wake-up hydration work cleanly", async () => {
  const mock = createStatefulTabsMock({
    windows: [
      { id: 10, type: "normal", incognito: false },
      { id: 20, type: "normal", incognito: false },
    ],
    tabs: [
      { id: 1, windowId: 10, index: 0, pinned: true, cookieStoreId: "firefox-container-2" },
      { id: 2, windowId: 10, index: 1, cookieStoreId: "firefox-container-2" },
      { id: 3, windowId: 10, index: 2, cookieStoreId: "firefox-container-1" },
      { id: 4, windowId: 20, index: 0, cookieStoreId: "firefox-container-1" },
    ],
  });

  const grouper = createContainerGrouper(mock.browserApi);
  await grouper.init();

  // Unpinning Work tab #1 moves it into Work group in window 10
  const tab1 = mock.tabsMap.get(1);
  tab1.pinned = false;
  await grouper.handleTabUpdated(1, { pinned: false }, { ...tab1 });
  assert.equal(mock.tabsMap.get(1).groupId, mock.tabsMap.get(2).groupId);

  // Moving Personal tab #3 from window 10 to window 20 joins window 20's Personal group
  const tab3 = mock.tabsMap.get(3);
  tab3.windowId = 20;
  tab3.groupId = -1;
  tab3.index = 1;
  await grouper.handleTabDetached(3, { oldWindowId: 10 });
  await grouper.handleTabAttached(3, { newWindowId: 20 });
  assert.equal(mock.tabsMap.get(3).groupId, mock.tabsMap.get(4).groupId);

  // Renaming/recoloring container updates group labels (preserving *)
  mock.setContainers([
    { cookieStoreId: "firefox-container-1", name: "Home", color: "green" },
    { cookieStoreId: "firefox-container-2", name: "Office", color: "red" },
    { cookieStoreId: "firefox-container-3", name: "Banking", color: "turquoise" },
  ]);
  await grouper.handleContainerUpdated();
  const win10WorkGroup = mock.groupsMap.get(mock.tabsMap.get(2).groupId);
  assert.equal(win10WorkGroup.title, "⊞ Office");
  assert.equal(win10WorkGroup.color, "red");

  // Simulate manual drag -> ⊞ Office* followed by MV3 event-page restart (hydrates without reverting!)
  await mock.userMoveTabToGroup(1, -1);
  await grouper.handleTabUpdated(1, { groupId: -1 }, { ...mock.tabsMap.get(1) });
  assert.equal(win10WorkGroup.title, "⊞ Office*");

  const wokenGrouper = createContainerGrouper(mock.browserApi);
  await wokenGrouper.init();
  assert.ok(mock.sessionStore[SESSION_STORAGE_KEY]?.sessionInitialized);
  assert.equal(mock.tabsMap.get(1).groupId, -1);
  assert.equal(win10WorkGroup.title, "⊞ Office*");

  // ungroupAllManagedGroups ungroups container groups across windows
  await wokenGrouper.ungroupAllManagedGroups();
  assert.equal(mock.tabsMap.get(2).groupId, -1);
  assert.equal(mock.tabsMap.get(4).groupId, -1);
  assert.equal(mock.groupsMap.size, 0);
});

test("oldest-tab order mode orders groups by oldest open tab, survives manual reorder & tab closes until Regroup", async () => {
  const mock = createStatefulTabsMock({
    tabs: [
      { id: 1, windowId: 10, index: 0, pinned: true, cookieStoreId: "firefox-default" },
      { id: 10, windowId: 10, index: 1, cookieStoreId: "firefox-container-2" }, // Work t1 (oldest)
      { id: 11, windowId: 10, index: 2, cookieStoreId: "firefox-container-1" }, // Personal t2
      { id: 12, windowId: 10, index: 3, cookieStoreId: "firefox-container-2" }, // Work t5
      { id: 13, windowId: 10, index: 4, cookieStoreId: "firefox-default" },
    ],
  });

  const grouper = createContainerGrouper(mock.browserApi, {
    getOrderMode: () => "oldest-tab",
  });
  mock.browserApi.tabs.onUpdated.addListener((id, info, tab) =>
    grouper.handleTabUpdated(id, info, tab)
  );
  mock.browserApi.tabs.onRemoved.addListener((id, removeInfo) =>
    grouper.handleTabRemoved(id, removeInfo)
  );
  await grouper.init();

  // Initial order: [Pinned] -> [Work (t1=10)] -> [Personal (t2=11)] -> [Default]
  assert.deepEqual(
    mock.getWindowLayout(10).map((t) => [t.id, t.groupTitle]),
    [
      [1, null],
      [10, "⊞ Work"],
      [12, "⊞ Work"],
      [11, "⊞ Personal"],
      [13, null],
    ]
  );

  // Close Work's oldest tab (10) -> does NOT dynamically reorder groups immediately
  await mock.userCloseTab(10);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(
    mock.getWindowLayout(10).map((t) => [t.id, t.groupTitle]),
    [
      [1, null],
      [12, "⊞ Work"],
      [11, "⊞ Personal"],
      [13, null],
    ]
  );

  // Regroup -> Personal (t2=11) moves ahead of Work (t5=12)
  await grouper.organizeWindow(10);
  assert.deepEqual(
    mock.getWindowLayout(10).map((t) => [t.id, t.groupTitle]),
    [
      [1, null],
      [11, "⊞ Personal"],
      [12, "⊞ Work"],
      [13, null],
    ]
  );

  // New Banking tab opens -> new Banking group goes to end of container groups (before Default)
  const bankingTab = await mock.createTab({ cookieStoreId: "firefox-container-3" });
  await grouper.handleTabCreated(bankingTab);
  assert.deepEqual(
    mock.getWindowLayout(10).map((t) => [t.id, t.groupTitle]),
    [
      [1, null],
      [11, "⊞ Personal"],
      [12, "⊞ Work"],
      [bankingTab.id, "⊞ Banking"],
      [13, null],
    ]
  );

  // User manually reorders Banking group before Personal -> stays there until Regroup
  const bankingGroupId = mock.tabsMap.get(bankingTab.id).groupId;
  await mock.browserApi.tabGroups.move(bankingGroupId, { index: 1 });
  assert.deepEqual(
    mock.getWindowLayout(10).map((t) => [t.id, t.groupTitle]),
    [
      [1, null],
      [bankingTab.id, "⊞ Banking"],
      [11, "⊞ Personal"],
      [12, "⊞ Work"],
      [13, null],
    ]
  );

  // Regroup restores Personal -> Work -> Banking
  await grouper.organizeWindow(10);
  assert.deepEqual(
    mock.getWindowLayout(10).map((t) => [t.id, t.groupTitle]),
    [
      [1, null],
      [11, "⊞ Personal"],
      [12, "⊞ Work"],
      [bankingTab.id, "⊞ Banking"],
      [13, null],
    ]
  );
});
