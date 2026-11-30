import assert from "node:assert/strict";
import test from "node:test";
import {
  createContainerGrouper,
  SESSION_STORAGE_KEY,
} from "../src/background/container-grouper.js";
import { createStatefulTabsMock } from "./helpers/mock-tab-groups.js";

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
      {
        id: 1,
        windowId: 10,
        index: 0,
        pinned: true,
        cookieStoreId: "firefox-container-2",
      },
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
