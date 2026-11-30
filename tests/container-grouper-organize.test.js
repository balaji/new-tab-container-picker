import assert from "node:assert/strict";
import test from "node:test";
import { createContainerGrouper } from "../src/background/container-grouper.js";
import { createStatefulTabsMock } from "./helpers/mock-tab-groups.js";

test("organizeWindow orders [Pinned] -> [Container groups in Firefox container order] -> [Default] and preserves manual Default groups", async () => {
  const mock = createStatefulTabsMock({
    windows: [
      { id: 10, type: "normal", incognito: false },
      { id: 20, type: "normal", incognito: true },
      { id: 30, type: "popup", incognito: false },
    ],
    groups: [{ id: 77, windowId: 10, title: "Reading List", color: "purple" }],
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        pinned: true,
        cookieStoreId: "firefox-container-2",
      },
      { id: 2, windowId: 10, index: 1, cookieStoreId: "firefox-default", groupId: 77 },
      { id: 3, windowId: 10, index: 2, cookieStoreId: "firefox-container-3" },
      { id: 4, windowId: 10, index: 3, cookieStoreId: "firefox-container-1" },
      { id: 5, windowId: 10, index: 4, cookieStoreId: "firefox-default" },
      { id: 6, windowId: 10, index: 5, cookieStoreId: "firefox-container-2" },
      {
        id: 7,
        windowId: 20,
        index: 0,
        incognito: true,
        cookieStoreId: "firefox-default",
      },
      { id: 8, windowId: 30, index: 0, cookieStoreId: "firefox-container-1" },
    ],
  });

  const grouper = createContainerGrouper(mock.browserApi);
  await grouper.organizeAllWindows();

  const layout = mock.getWindowLayout(10);
  assert.deepEqual(
    layout.map((t) => ({
      id: t.id,
      groupTitle: t.groupTitle,
      groupColor: t.groupColor,
    })),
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
