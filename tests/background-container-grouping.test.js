import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundController } from "../src/background.js";
import { createMockBrowser } from "./helpers/mock-browser.js";
import { attachTabGroupsToMock } from "./helpers/mock-tab-groups.js";

test("17. groupTabsByContainer organizes open windows on enable, handles pause vs disable, and supports regroup-current-window", async () => {
  const mock = createMockBrowser({
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        pinned: true,
        cookieStoreId: "firefox-container-2",
        url: "https://pinned.example",
      },
      {
        id: 2,
        windowId: 10,
        index: 1,
        pinned: false,
        cookieStoreId: "firefox-default",
        url: "https://default.example",
      },
      {
        id: 3,
        windowId: 10,
        index: 2,
        pinned: false,
        cookieStoreId: "firefox-container-2",
        url: "https://work.example",
      },
      {
        id: 4,
        windowId: 10,
        index: 3,
        pinned: false,
        cookieStoreId: "firefox-container-1",
        url: "https://personal.example",
      },
    ],
  });
  const { groupsMap, getWinTabsSorted } = attachTabGroupsToMock(mock);

  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();
  assert.equal(controller.isGroupByContainerEnabled(), false);
  assert.equal(groupsMap.size, 0);

  // Enable groupTabsByContainer -> organizes window into [Pinned] -> [Personal] -> [Work] -> [Default]
  await mock.browser.storage.local.set({ groupTabsByContainer: true });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(controller.isGroupByContainerEnabled(), true);
  assert.deepEqual(
    getWinTabsSorted(10).map((t) => ({
      id: t.id,
      title: t.groupId === -1 ? null : groupsMap.get(t.groupId)?.title,
    })),
    [
      { id: 1, title: null },
      { id: 4, title: "⊞ Personal" },
      { id: 3, title: "⊞ Work" },
      { id: 2, title: null },
    ]
  );

  // User manually drags Work tab #3 out -> Work group deleted (only 1 tab)
  await mock.browser.tabs.ungroup([3]);
  await new Promise((r) => setTimeout(r, 10));
  const workGroup = [...groupsMap.values()].find((g) => g.title.includes("Work"));
  assert.equal(workGroup, undefined); // only 1 tab was in Work, so ungrouping deleted group

  // Re-organize cleanly, then add another Work tab so manual drag leaves group alive with *
  await mock.browser.runtime.sendMessage({
    type: "regroup-current-window",
    windowId: 10,
  });
  const work2 = await mock.simulateNewTab({
    url: "https://work2.example",
    cookieStoreId: "firefox-container-2",
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mock.tabsMap.get(work2.id).groupId, mock.tabsMap.get(3).groupId);

  // Drag work2 out -> ⊞ Work*
  await mock.browser.tabs.ungroup([work2.id]);
  await new Promise((r) => setTimeout(r, 10));
  const liveWorkGroup = groupsMap.get(mock.tabsMap.get(3).groupId);
  assert.equal(liveWorkGroup.title, "⊞ Work*");

  // Pausing extensionEnabled=false leaves existing groups intact
  await mock.browser.storage.local.set({ extensionEnabled: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(groupsMap.size, 2);

  // Resuming extensionEnabled=true re-organizes and clears *
  await mock.browser.storage.local.set({ extensionEnabled: true });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(groupsMap.get(mock.tabsMap.get(3).groupId).title, "⊞ Work");
  assert.equal(mock.tabsMap.get(work2.id).groupId, mock.tabsMap.get(3).groupId);

  // Turning groupTabsByContainer OFF ungroups all managed groups
  await mock.browser.storage.local.set({ groupTabsByContainer: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(groupsMap.size, 0);
  for (const t of mock.tabsMap.values()) {
    assert.equal(t.groupId, -1);
  }

  controller.destroy();
});

test("18. groupTabsByContainer coexists cleanly with newTabMode='picker' and routes picked container tabs into groups", async () => {
  const mock = createMockBrowser({
    localStorage: { newTabMode: "picker", groupTabsByContainer: true },
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        pinned: false,
        cookieStoreId: "firefox-default",
        url: "https://default.example",
      },
      {
        id: 2,
        windowId: 10,
        index: 1,
        pinned: false,
        cookieStoreId: "firefox-container-2",
        url: "https://work.example",
      },
    ],
  });
  const { groupsMap, getWinTabsSorted } = attachTabGroupsToMock(mock);

  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  // Cmd+T opens about:newtab -> replaced by in-tab picker without crashing containerGrouper
  const newTab = await mock.simulateNewTab({ url: "about:newtab", index: 2 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mock.tabsMap.has(newTab.id), false);

  // Picker creates a Work container tab at index 2 -> automatically joins Work group
  const workGroupId = mock.tabsMap.get(2).groupId;
  const pickedTab = await mock.browser.tabs.create({
    windowId: 10,
    index: 2,
    cookieStoreId: "firefox-container-2",
    active: true,
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mock.tabsMap.get(pickedTab.id).groupId, workGroupId);
  assert.equal(groupsMap.get(workGroupId).title, "⊞ Work");
  assert.deepEqual(
    getWinTabsSorted(10).map((t) => t.cookieStoreId),
    ["firefox-container-2", "firefox-container-2", "firefox-default", "firefox-default"]
  );

  controller.destroy();
});

test("19. Switching containerGroupOrder to oldest-tab re-sorts groups by oldest open tab on change and on regroup", async () => {
  const mock = createMockBrowser({
    localStorage: { groupTabsByContainer: true },
    tabs: [
      {
        id: 1,
        windowId: 10,
        index: 0,
        pinned: false,
        cookieStoreId: "firefox-container-2",
        url: "https://work-1.example",
      },
      {
        id: 2,
        windowId: 10,
        index: 1,
        pinned: false,
        cookieStoreId: "firefox-container-1",
        url: "https://personal.example",
      },
      {
        id: 3,
        windowId: 10,
        index: 2,
        pinned: false,
        cookieStoreId: "firefox-container-2",
        url: "https://work-2.example",
      },
    ],
  });
  const { groupsMap, getWinTabsSorted } = attachTabGroupsToMock(mock);

  const controller = createBackgroundController(mock.browser);
  await controller.ensureInitialized();

  // Default order: Firefox container order -> Personal (id 2), Work (id 1, 3)
  assert.deepEqual(
    getWinTabsSorted(10).map((t) => groupsMap.get(t.groupId)?.title),
    ["⊞ Personal", "⊞ Work", "⊞ Work"]
  );

  // Switch containerGroupOrder to oldest-tab -> Work (tab 1) moves before Personal (tab 2)
  await mock.browser.storage.local.set({ containerGroupOrder: "oldest-tab" });
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(
    getWinTabsSorted(10).map((t) => [t.id, groupsMap.get(t.groupId)?.title]),
    [
      [1, "⊞ Work"],
      [3, "⊞ Work"],
      [2, "⊞ Personal"],
    ]
  );

  // Close Work's oldest tab (1) -> does NOT reorder immediately
  await mock.browser.tabs.remove(1);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(
    getWinTabsSorted(10).map((t) => [t.id, groupsMap.get(t.groupId)?.title]),
    [
      [3, "⊞ Work"],
      [2, "⊞ Personal"],
    ]
  );

  // Regroup -> Personal (tab 2) now moves ahead of Work (tab 3)
  await mock.browser.runtime.sendMessage({
    type: "regroup-current-window",
    windowId: 10,
  });
  assert.deepEqual(
    getWinTabsSorted(10).map((t) => [t.id, groupsMap.get(t.groupId)?.title]),
    [
      [2, "⊞ Personal"],
      [3, "⊞ Work"],
    ]
  );

  controller.destroy();
});
