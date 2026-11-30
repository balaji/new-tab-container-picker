import assert from "node:assert/strict";
import test from "node:test";
import {
  CONTAINER_GROUP_ICON_PREFIX,
  computeDefaultTabInsertIndex,
  computeGroupModifiedState,
  computeNewGroupInsertIndex,
  formatContainerGroupTitle,
  isContainerCookieStoreId,
  isContainerGroupTitleMatch,
  orderContainersForWindow,
  TAB_GROUP_ID_NONE,
} from "../src/lib/container-grouping.js";
import { DEFAULT_COOKIE_STORE_ID } from "../src/lib/containers.js";
import {
  CONTAINER_GROUP_ORDER_FIREFOX,
  CONTAINER_GROUP_ORDER_OLDEST_TAB,
} from "../src/lib/settings.js";

test("isContainerCookieStoreId distinguishes containers from Default and empty values", () => {
  assert.equal(isContainerCookieStoreId("firefox-container-1"), true);
  assert.equal(isContainerCookieStoreId(DEFAULT_COOKIE_STORE_ID), false);
  assert.equal(isContainerCookieStoreId(""), false);
  assert.equal(isContainerCookieStoreId(null), false);
  assert.equal(isContainerCookieStoreId(undefined), false);
});

test("formatContainerGroupTitle and isContainerGroupTitleMatch handle clean and * titles", () => {
  assert.equal(CONTAINER_GROUP_ICON_PREFIX, "\u229e ");
  assert.equal(formatContainerGroupTitle("Work", false), "⊞ Work");
  assert.equal(formatContainerGroupTitle("Work", true), "⊞ Work*");

  assert.equal(isContainerGroupTitleMatch("⊞ Work", "Work"), true);
  assert.equal(isContainerGroupTitleMatch("⊞ Work*", "Work"), true);
  assert.equal(isContainerGroupTitleMatch("Work", "Work"), true);
  assert.equal(isContainerGroupTitleMatch("Work*", "Work"), true);
  assert.equal(isContainerGroupTitleMatch("⊞ Work**", "Work"), false);
  assert.equal(isContainerGroupTitleMatch("⊞ Personal", "Work"), false);
  assert.equal(isContainerGroupTitleMatch("⊞ Work", ""), false);
});

test("computeGroupModifiedState detects foreign tabs, stray container tabs, and self-heals", () => {
  // Clean group: all Work unpinned tabs inside Work group, no foreign tabs
  assert.equal(
    computeGroupModifiedState({
      groupId: 10,
      cookieStoreId: "firefox-container-2",
      unpinnedTabs: [
        { id: 1, pinned: false, groupId: 10, cookieStoreId: "firefox-container-2" },
        {
          id: 2,
          pinned: false,
          groupId: TAB_GROUP_ID_NONE,
          cookieStoreId: DEFAULT_COOKIE_STORE_ID,
        },
      ],
    }),
    false
  );

  // Pinned tab in the same container must NOT mark the group dirty
  assert.equal(
    computeGroupModifiedState({
      groupId: 10,
      cookieStoreId: "firefox-container-2",
      unpinnedTabs: [
        {
          id: 0,
          pinned: true,
          groupId: TAB_GROUP_ID_NONE,
          cookieStoreId: "firefox-container-2",
        },
        { id: 1, pinned: false, groupId: 10, cookieStoreId: "firefox-container-2" },
      ],
    }),
    false
  );

  // Foreign container tab inside this group -> dirty
  assert.equal(
    computeGroupModifiedState({
      groupId: 10,
      cookieStoreId: "firefox-container-2",
      unpinnedTabs: [
        { id: 1, pinned: false, groupId: 10, cookieStoreId: "firefox-container-2" },
        { id: 2, pinned: false, groupId: 10, cookieStoreId: "firefox-container-1" },
      ],
    }),
    true
  );

  // Default tab inside this group -> dirty
  assert.equal(
    computeGroupModifiedState({
      groupId: 10,
      cookieStoreId: "firefox-container-2",
      unpinnedTabs: [
        { id: 1, pinned: false, groupId: 10, cookieStoreId: "firefox-container-2" },
        { id: 2, pinned: false, groupId: 10, cookieStoreId: DEFAULT_COOKIE_STORE_ID },
      ],
    }),
    true
  );

  // Stray unpinned tab of this container sitting ungrouped -> dirty
  assert.equal(
    computeGroupModifiedState({
      groupId: 10,
      cookieStoreId: "firefox-container-2",
      unpinnedTabs: [
        { id: 1, pinned: false, groupId: 10, cookieStoreId: "firefox-container-2" },
        {
          id: 2,
          pinned: false,
          groupId: TAB_GROUP_ID_NONE,
          cookieStoreId: "firefox-container-2",
        },
      ],
    }),
    true
  );

  // Stray unpinned tab of this container sitting inside another group -> dirty
  assert.equal(
    computeGroupModifiedState({
      groupId: 10,
      cookieStoreId: "firefox-container-2",
      unpinnedTabs: [
        { id: 1, pinned: false, groupId: 10, cookieStoreId: "firefox-container-2" },
        { id: 2, pinned: false, groupId: 11, cookieStoreId: "firefox-container-2" },
      ],
    }),
    true
  );
});

test("computeNewGroupInsertIndex orders new container groups accurately after pinned tabs", () => {
  const containers = [
    { cookieStoreId: "c1" },
    { cookieStoreId: "c2" },
    { cookieStoreId: "c3" },
  ];

  // No existing groups, 1 pinned tab, new tab at end (index 3) -> move leftward to 1
  assert.equal(
    computeNewGroupInsertIndex({
      cookieStoreId: "c2",
      containers,
      managedGroups: new Map(),
      tabs: [
        { index: 0, pinned: true, groupId: -1 },
        { index: 1, pinned: false, groupId: -1 },
        { index: 2, pinned: false, groupId: -1 },
        { index: 3, pinned: false, groupId: 99 },
      ],
      currentTabIndex: 3,
    }),
    1
  );

  // c1 (indices 1..2) and c3 (index 3) exist; c2 created at index 5 -> move leftward to 3
  assert.equal(
    computeNewGroupInsertIndex({
      cookieStoreId: "c2",
      containers,
      managedGroups: new Map([
        ["c1", 10],
        ["c3", 30],
      ]),
      tabs: [
        { index: 0, pinned: true, groupId: -1 },
        { index: 1, pinned: false, groupId: 10 },
        { index: 2, pinned: false, groupId: 10 },
        { index: 3, pinned: false, groupId: 30 },
        { index: 4, pinned: false, groupId: -1 },
        { index: 5, pinned: false, groupId: 20 },
      ],
      currentTabIndex: 5,
    }),
    3
  );

  // c3 exists at index 2..3, c1 created at index 0 (wait: pinned=0, c1 at 4) -> insert before c3 at index 2
  assert.equal(
    computeNewGroupInsertIndex({
      cookieStoreId: "c1",
      containers,
      managedGroups: new Map([["c3", 30]]),
      tabs: [
        { index: 0, pinned: false, groupId: -1 },
        { index: 1, pinned: false, groupId: -1 },
        { index: 2, pinned: false, groupId: 30 },
        { index: 3, pinned: false, groupId: 30 },
        { index: 4, pinned: false, groupId: 10 },
      ],
      currentTabIndex: 4,
    }),
    2
  );

  // Rightward shift: c1 exists at 2..3, c2 created at 0 -> rawTarget=4, adjusted = 4 - 1 = 3
  assert.equal(
    computeNewGroupInsertIndex({
      cookieStoreId: "c2",
      containers,
      managedGroups: new Map([["c1", 10]]),
      tabs: [
        { index: 0, pinned: false, groupId: 20 },
        { index: 1, pinned: false, groupId: -1 },
        { index: 2, pinned: false, groupId: 10 },
        { index: 3, pinned: false, groupId: 10 },
      ],
      currentTabIndex: 0,
    }),
    3
  );
});

test("computeDefaultTabInsertIndex places Default tabs after all pinned and container groups", () => {
  const managedGroupIds = new Set([10, 20]);
  const tabs = [
    { index: 0, pinned: true, groupId: -1 },
    { index: 1, pinned: false, groupId: -1 }, // Default tab before container groups
    { index: 2, pinned: false, groupId: 10 },
    { index: 3, pinned: false, groupId: 20 },
    { index: 4, pinned: false, groupId: -1 }, // Default tab already in Default section
  ];

  // Tab at index 1 needs to move rightward after index 3 (rawTarget=4, adjusted=3)
  assert.equal(
    computeDefaultTabInsertIndex({ tabs, managedGroupIds, currentTabIndex: 1 }),
    3
  );
  // Tab at index 4 is already after managed groups -> null
  assert.equal(
    computeDefaultTabInsertIndex({ tabs, managedGroupIds, currentTabIndex: 4 }),
    null
  );
});

test("orderContainersForWindow supports Firefox container order and oldest-open-tab order", () => {
  const containers = [
    { cookieStoreId: "c1" }, // Personal
    { cookieStoreId: "c2" }, // Work
    { cookieStoreId: "c3" }, // Banking
  ];
  const unpinnedTabs = [
    { id: 10, pinned: false, cookieStoreId: "c2" }, // seq 1 (oldest)
    { id: 11, pinned: false, cookieStoreId: "c1" }, // seq 2
    { id: 12, pinned: false, cookieStoreId: "c2" }, // seq 5
    { id: 13, pinned: true, cookieStoreId: "c3" }, // pinned (ignored)
  ];
  const tabCreationOrder = new Map([
    [10, 1],
    [11, 2],
    [12, 5],
    [13, 0],
  ]);

  assert.deepEqual(
    orderContainersForWindow({
      containers,
      unpinnedTabs,
      orderMode: CONTAINER_GROUP_ORDER_FIREFOX,
      tabCreationOrder,
    }).map((c) => c.cookieStoreId),
    ["c1", "c2", "c3"]
  );

  // c2 has oldest unpinned tab (seq 1), then c1 (seq 2), then empty/pinned-only c3 (Infinity)
  assert.deepEqual(
    orderContainersForWindow({
      containers,
      unpinnedTabs,
      orderMode: CONTAINER_GROUP_ORDER_OLDEST_TAB,
      tabCreationOrder,
    }).map((c) => c.cookieStoreId),
    ["c2", "c1", "c3"]
  );

  // Closing Work's oldest tab (10) makes Personal (seq 2) older than Work (seq 5)
  assert.deepEqual(
    orderContainersForWindow({
      containers,
      unpinnedTabs: unpinnedTabs.filter((t) => t.id !== 10),
      orderMode: CONTAINER_GROUP_ORDER_OLDEST_TAB,
      tabCreationOrder,
    }).map((c) => c.cookieStoreId),
    ["c1", "c2", "c3"]
  );
});

test("computeNewGroupInsertIndex places brand-new container groups at end of container section in oldest-tab mode", () => {
  const containers = [
    { cookieStoreId: "c1" },
    { cookieStoreId: "c2" },
    { cookieStoreId: "c3" },
  ];
  const managedGroups = new Map([
    ["c2", 20],
    ["c1", 10],
  ]);

  // c3 opens at index 5 -> move leftward to index 3 (right after c2@1 and c1@2, before Default@3..4)
  assert.equal(
    computeNewGroupInsertIndex({
      cookieStoreId: "c3",
      containers,
      managedGroups,
      orderMode: CONTAINER_GROUP_ORDER_OLDEST_TAB,
      tabs: [
        { index: 0, pinned: true, groupId: -1 },
        { index: 1, pinned: false, groupId: 20 },
        { index: 2, pinned: false, groupId: 10 },
        { index: 3, pinned: false, groupId: -1 },
        { index: 4, pinned: false, groupId: -1 },
        { index: 5, pinned: false, groupId: 30 },
      ],
      currentTabIndex: 5,
    }),
    3
  );

  // Rightward move when c3 opened at index 1 ahead of c2@2 and c1@3 -> rawTarget=4, adjusted=3
  assert.equal(
    computeNewGroupInsertIndex({
      cookieStoreId: "c3",
      containers,
      managedGroups,
      orderMode: CONTAINER_GROUP_ORDER_OLDEST_TAB,
      tabs: [
        { index: 0, pinned: true, groupId: -1 },
        { index: 1, pinned: false, groupId: 30 },
        { index: 2, pinned: false, groupId: 20 },
        { index: 3, pinned: false, groupId: 10 },
      ],
      currentTabIndex: 1,
    }),
    3
  );
});
