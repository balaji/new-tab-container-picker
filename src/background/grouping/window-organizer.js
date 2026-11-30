import {
  computeDefaultTabInsertIndex,
  computeGroupModifiedState,
  computeNewGroupInsertIndex,
  formatContainerGroupTitle,
  isContainerCookieStoreId,
  isContainerGroupTitleMatch,
  orderContainersForWindow,
} from "../../lib/container-grouping.js";
import { mapContainerColorToTabGroupColor } from "../../lib/containers.js";
import {
  getOrderedContainers,
  isNormalWindow,
  isTabGroupsSupported,
  querySortedWindowTabs,
} from "./window-queue.js";

/**
 * Create the per-window tab-group reconciliation, sorting, and label-syncing engine.
 * @param {{
 *   browserApi: object,
 *   state: import("./group-state.js").ContainerGroupState,
 *   queue: import("./window-queue.js").WindowQueue,
 *   isEnabled: () => boolean,
 *   getOrderMode: () => string,
 *   isOwnTab: (tab: object) => boolean,
 * }} deps
 */
export function createWindowOrganizer({
  browserApi,
  state,
  queue,
  isEnabled,
  getOrderMode,
  isOwnTab,
}) {
  async function fetchWindowSnapshot(windowId) {
    return Promise.all([
      querySortedWindowTabs(browserApi, windowId),
      browserApi.tabGroups.query({ windowId }),
    ]);
  }

  async function syncGroupAppearance(groupId, liveGroup, container, isModified) {
    const expectedTitle = formatContainerGroupTitle(container.name, isModified);
    const expectedColor = mapContainerColorToTabGroupColor(container.color);
    if (
      !liveGroup ||
      liveGroup.title !== expectedTitle ||
      liveGroup.color !== expectedColor
    ) {
      await browserApi.tabGroups.update(groupId, {
        title: expectedTitle,
        color: expectedColor,
      });
    }
  }

  function adoptExistingGroups(windowManaged, liveGroups, unpinnedTabs, containers) {
    const claimedGroupIds = new Set(windowManaged.values());
    let changed = false;

    for (const container of containers) {
      if (windowManaged.has(container.cookieStoreId)) {
        continue;
      }

      let bestGroup = null;
      let bestScore = -1;
      for (const group of liveGroups) {
        if (claimedGroupIds.has(group.id)) {
          continue;
        }
        if (!isContainerGroupTitleMatch(group.title, container.name)) {
          continue;
        }
        const groupTabs = unpinnedTabs.filter((t) => t.groupId === group.id);
        const hasTarget = groupTabs.some(
          (t) => t.cookieStoreId === container.cookieStoreId
        );
        if (!hasTarget) {
          continue;
        }
        const allTarget = groupTabs.every(
          (t) => t.cookieStoreId === container.cookieStoreId
        );
        const score = allTarget ? 2 : 1;
        if (score > bestScore) {
          bestScore = score;
          bestGroup = group;
        }
      }

      if (bestGroup) {
        windowManaged.set(container.cookieStoreId, bestGroup.id);
        claimedGroupIds.add(bestGroup.id);
        changed = true;
      }
    }

    return changed;
  }

  async function syncLabelsInWindow(
    windowId,
    windowManaged,
    allTabs,
    liveGroups,
    containers
  ) {
    const containerById = new Map(
      containers.map((c) => [c.cookieStoreId, c])
    );
    const groupById = new Map(liveGroups.map((g) => [g.id, g]));
    const unpinnedTabs = allTabs.filter((t) => t.pinned !== true);

    await queue.runInternalOp(windowId, async () => {
      for (const [cookieStoreId, groupId] of [...windowManaged.entries()]) {
        const container = containerById.get(cookieStoreId);
        const liveGroup = groupById.get(groupId);
        if (!container || !liveGroup) {
          windowManaged.delete(cookieStoreId);
          continue;
        }

        const isModified = computeGroupModifiedState({
          groupId,
          cookieStoreId,
          unpinnedTabs,
        });
        await syncGroupAppearance(groupId, liveGroup, container, isModified);
      }
    });
  }

  async function refreshWindowLabelsInternal(windowId) {
    if (!isEnabled() || !(await isNormalWindow(browserApi, windowId))) {
      return;
    }
    const windowManaged = state.getWindowMap(windowId);
    if (!windowManaged || windowManaged.size === 0) {
      return;
    }

    const [[allTabs, liveGroups], containers] = await Promise.all([
      fetchWindowSnapshot(windowId),
      getOrderedContainers(browserApi),
    ]);
    if (containers.length === 0) {
      return;
    }

    state.pruneWindowMap(windowManaged, new Set(liveGroups.map((g) => g.id)));
    await syncLabelsInWindow(
      windowId,
      windowManaged,
      allTabs,
      liveGroups,
      containers
    );
    await state.persist();
  }

  async function organizeWindowInternal(windowId) {
    if (!isEnabled() || !(await isNormalWindow(browserApi, windowId))) {
      return;
    }

    const containers = await getOrderedContainers(browserApi);
    if (containers.length === 0) {
      return;
    }

    const windowManaged = state.getOrCreateWindowMap(windowId);

    await queue.runInternalOp(windowId, async () => {
      let [allTabs, liveGroups] = await fetchWindowSnapshot(windowId);
      state.seedTabCreationOrder(allTabs);

      state.pruneWindowMap(windowManaged, new Set(liveGroups.map((g) => g.id)));
      adoptExistingGroups(
        windowManaged,
        liveGroups,
        allTabs.filter((t) => t.pinned !== true),
        containers
      );

      const managedGroupIds = new Set(windowManaged.values());
      const defaultIdsToUngroup = allTabs
        .filter(
          (t) =>
            t.pinned !== true &&
            !isOwnTab(t) &&
            !isContainerCookieStoreId(t.cookieStoreId) &&
            managedGroupIds.has(t.groupId)
        )
        .map((t) => t.id);

      if (defaultIdsToUngroup.length > 0) {
        await browserApi.tabs.ungroup(defaultIdsToUngroup);
        [allTabs, liveGroups] = await fetchWindowSnapshot(windowId);
        state.pruneWindowMap(
          windowManaged,
          new Set(liveGroups.map((g) => g.id))
        );
      }

      const orderedContainers = orderContainersForWindow({
        containers,
        unpinnedTabs: allTabs.filter((t) => t.pinned !== true && !isOwnTab(t)),
        orderMode: getOrderMode(),
        tabCreationOrder: state.tabCreatedOrder,
      });

      let cursor = allTabs.filter((t) => t.pinned === true).length;

      for (const container of orderedContainers) {
        const containerTabs = allTabs.filter(
          (t) =>
            t.pinned !== true &&
            !isOwnTab(t) &&
            t.cookieStoreId === container.cookieStoreId
        );

        if (containerTabs.length === 0) {
          windowManaged.delete(container.cookieStoreId);
          continue;
        }

        const tabIds = containerTabs.map((t) => t.id);
        let groupId = windowManaged.get(container.cookieStoreId);
        const liveGroupSet = new Set(liveGroups.map((g) => g.id));
        let mutated = false;

        if (typeof groupId === "number" && liveGroupSet.has(groupId)) {
          const missingIds = containerTabs
            .filter((t) => t.groupId !== groupId)
            .map((t) => t.id);
          if (missingIds.length > 0) {
            await browserApi.tabs.group({ groupId, tabIds: missingIds });
            mutated = true;
          }
        } else {
          groupId = await browserApi.tabs.group({
            createProperties: { windowId },
            tabIds,
          });
          windowManaged.set(container.cookieStoreId, groupId);
          mutated = true;
        }

        if (mutated) {
          [allTabs, liveGroups] = await fetchWindowSnapshot(windowId);
        }

        const liveGroup = liveGroups.find((g) => g.id === groupId);
        await syncGroupAppearance(groupId, liveGroup, container, false);

        const groupTabIndices = allTabs
          .filter((t) => t.pinned !== true && t.groupId === groupId)
          .map((t) => t.index);
        if (groupTabIndices.length > 0) {
          const leftmostIndex = Math.min(...groupTabIndices);
          if (leftmostIndex !== cursor) {
            await browserApi.tabGroups.move(groupId, { index: cursor });
            allTabs = await querySortedWindowTabs(browserApi, windowId);
          }
        }

        cursor += containerTabs.length;
      }
    });

    await state.persist();
  }

  async function placeTabInternal(tabId, windowId) {
    if (!isEnabled() || !(await isNormalWindow(browserApi, windowId))) {
      return;
    }

    let tab;
    try {
      tab = await browserApi.tabs.get(tabId);
    } catch {
      return;
    }

    if (
      !tab ||
      tab.windowId !== windowId ||
      tab.pinned === true ||
      tab.incognito === true ||
      isOwnTab(tab)
    ) {
      return;
    }

    state.trackTabCreated(tab);

    const containers = await getOrderedContainers(browserApi);
    if (containers.length === 0) {
      return;
    }

    const windowManaged = state.getOrCreateWindowMap(windowId);

    await queue.runInternalOp(windowId, async () => {
      let [allTabs, liveGroups] = await fetchWindowSnapshot(windowId);
      const liveGroupIds = new Set(liveGroups.map((g) => g.id));
      state.pruneWindowMap(windowManaged, liveGroupIds);

      if (isContainerCookieStoreId(tab.cookieStoreId)) {
        const container = containers.find(
          (c) => c.cookieStoreId === tab.cookieStoreId
        );
        if (!container) {
          return;
        }

        const existingGroupId = windowManaged.get(tab.cookieStoreId);
        if (
          typeof existingGroupId === "number" &&
          liveGroupIds.has(existingGroupId)
        ) {
          if (tab.groupId !== existingGroupId) {
            await browserApi.tabs.group({
              groupId: existingGroupId,
              tabIds: [tab.id],
            });
          }
          return;
        }

        const newGroupId = await browserApi.tabs.group({
          createProperties: { windowId },
          tabIds: [tab.id],
        });
        windowManaged.set(tab.cookieStoreId, newGroupId);
        await syncGroupAppearance(newGroupId, null, container, false);

        const freshTabs = await querySortedWindowTabs(browserApi, windowId);
        const freshTab = freshTabs.find((t) => t.id === tab.id);
        const otherManaged = new Map(windowManaged);
        otherManaged.delete(tab.cookieStoreId);

        const targetIndex = computeNewGroupInsertIndex({
          cookieStoreId: tab.cookieStoreId,
          containers,
          tabs: freshTabs,
          managedGroups: otherManaged,
          currentTabIndex: freshTab?.index,
          orderMode: getOrderMode(),
        });
        if (freshTab && freshTab.index !== targetIndex) {
          await browserApi.tabGroups.move(newGroupId, { index: targetIndex });
        }
        return;
      }

      const managedGroupIds = new Set(windowManaged.values());
      if (managedGroupIds.has(tab.groupId)) {
        await browserApi.tabs.ungroup([tab.id]);
        allTabs = await querySortedWindowTabs(browserApi, windowId);
      }

      const freshTab = allTabs.find((t) => t.id === tab.id);
      const targetIndex = computeDefaultTabInsertIndex({
        tabs: allTabs,
        managedGroupIds,
        currentTabIndex: freshTab?.index,
      });
      if (
        targetIndex !== null &&
        freshTab &&
        freshTab.index !== targetIndex
      ) {
        await browserApi.tabs.move(tab.id, { index: targetIndex });
      }
    });

    await refreshWindowLabelsInternal(windowId);
  }

  async function ungroupAllManagedGroups() {
    if (!isTabGroupsSupported(browserApi)) {
      state.clearAllManaged();
      return;
    }

    const entries = state.getManagedEntries();
    await Promise.all(
      entries.map(([windowId, windowManaged]) =>
        queue.enqueue(windowId, async () => {
          const managedGroupIds = new Set(windowManaged.values());
          windowManaged.clear();
          if (managedGroupIds.size === 0) {
            return;
          }
          await queue.runInternalOp(windowId, async () => {
            const tabs = await browserApi.tabs.query({ windowId });
            const tabIds = tabs
              .filter((t) => managedGroupIds.has(t.groupId))
              .map((t) => t.id);
            if (tabIds.length > 0) {
              await browserApi.tabs.ungroup(tabIds);
            }
          });
        })
      )
    );

    state.clearAllManaged();
    await state.persist();
  }

  return {
    refreshWindowLabelsInternal,
    organizeWindowInternal,
    placeTabInternal,
    ungroupAllManagedGroups,
  };
}
