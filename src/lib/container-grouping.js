import { DEFAULT_COOKIE_STORE_ID } from "./containers.js";
import {
  CONTAINER_GROUP_ORDER_FIREFOX,
  CONTAINER_GROUP_ORDER_OLDEST_TAB,
} from "./settings.js";

export const TAB_GROUP_ID_NONE = -1;
export const CONTAINER_GROUP_ICON_PREFIX = "\u229e ";

/**
 * Return true when cookieStoreId belongs to a non-default Firefox container.
 * @param {unknown} cookieStoreId
 * @returns {boolean}
 */
export function isContainerCookieStoreId(cookieStoreId) {
  return (
    typeof cookieStoreId === "string" &&
    cookieStoreId.length > 0 &&
    cookieStoreId !== DEFAULT_COOKIE_STORE_ID
  );
}

/**
 * Format a container group's pill title with the monochrome 2x2 grid prefix,
 * appending "*" when the group or its container tabs were manually moved out of
 * clean container grouping.
 * @param {unknown} containerName
 * @param {boolean} isModified
 * @returns {string}
 */
export function formatContainerGroupTitle(containerName, isModified) {
  const base = String(containerName ?? "");
  return `${CONTAINER_GROUP_ICON_PREFIX}${base}${isModified ? "*" : ""}`;
}

/**
 * Return true if an existing tab group's title matches the container name
 * (with or without the monochrome prefix, clean or with "*").
 * @param {unknown} groupTitle
 * @param {unknown} containerName
 * @returns {boolean}
 */
export function isContainerGroupTitleMatch(groupTitle, containerName) {
  if (
    typeof groupTitle !== "string" ||
    typeof containerName !== "string" ||
    containerName.length === 0
  ) {
    return false;
  }
  const prefixed = `${CONTAINER_GROUP_ICON_PREFIX}${containerName}`;
  return (
    groupTitle === prefixed ||
    groupTitle === `${prefixed}*` ||
    groupTitle === containerName ||
    groupTitle === `${containerName}*`
  );
}

/**
 * Determine whether a managed container group is in a modified (*) state.
 * A group is modified when it contains any tab from a different container or Default,
 * OR when any unpinned tab of its container sits outside this group.
 * @param {{
 *   groupId: number,
 *   cookieStoreId: string,
 *   unpinnedTabs: Array<{ pinned?: boolean, groupId?: number, cookieStoreId?: string }>,
 * }} params
 * @returns {boolean}
 */
export function computeGroupModifiedState({
  groupId,
  cookieStoreId,
  unpinnedTabs,
}) {
  if (!Array.isArray(unpinnedTabs)) {
    return false;
  }

  for (const tab of unpinnedTabs) {
    if (!tab || tab.pinned === true) {
      continue;
    }
    if (tab.groupId === groupId && tab.cookieStoreId !== cookieStoreId) {
      return true;
    }
    if (tab.cookieStoreId === cookieStoreId && tab.groupId !== groupId) {
      return true;
    }
  }

  return false;
}

/**
 * Order containers for a window according to the selected container group order mode.
 * @param {{
 *   containers: Array<{ cookieStoreId: string }>,
 *   unpinnedTabs: Array<{ id: number, pinned?: boolean, cookieStoreId?: string }>,
 *   orderMode?: string,
 *   tabCreationOrder?: Map<number, number>,
 * }} params
 * @returns {Array<{ cookieStoreId: string }>}
 */
export function orderContainersForWindow({
  containers,
  unpinnedTabs,
  orderMode = CONTAINER_GROUP_ORDER_FIREFOX,
  tabCreationOrder,
}) {
  if (!Array.isArray(containers)) {
    return [];
  }
  if (orderMode !== CONTAINER_GROUP_ORDER_OLDEST_TAB) {
    return [...containers];
  }

  const oldestByContainer = new Map();
  if (Array.isArray(unpinnedTabs)) {
    for (const tab of unpinnedTabs) {
      if (!tab || tab.pinned === true || !tab.cookieStoreId) {
        continue;
      }
      const key =
        tabCreationOrder instanceof Map && tabCreationOrder.has(tab.id)
          ? tabCreationOrder.get(tab.id)
          : tab.id;
      const prev = oldestByContainer.get(tab.cookieStoreId);
      if (prev === undefined || key < prev) {
        oldestByContainer.set(tab.cookieStoreId, key);
      }
    }
  }

  return containers
    .map((container, idx) => ({
      container,
      idx,
      oldestKey: oldestByContainer.get(container.cookieStoreId) ?? Infinity,
    }))
    .sort((a, b) =>
      a.oldestKey !== b.oldestKey ? a.oldestKey - b.oldestKey : a.idx - b.idx
    )
    .map((entry) => entry.container);
}

function sortTabsByIndex(tabs) {
  return Array.isArray(tabs) ? tabs.toSorted((a, b) => a.index - b.index) : [];
}

function countPinnedTabs(sortedTabs) {
  return sortedTabs.filter((t) => t.pinned === true).length;
}

function findMaxManagedIndex(sortedTabs, managedIds) {
  if (!managedIds || managedIds.size === 0) {
    return -1;
  }
  let maxIdx = -1;
  for (const tab of sortedTabs) {
    if (tab.pinned !== true && managedIds.has(tab.groupId)) {
      if (tab.index > maxIdx) {
        maxIdx = tab.index;
      }
    }
  }
  return maxIdx;
}

/**
 * Compute the target index for moving a newly created 1-tab container group into
 * [Pinned] -> [Container groups] -> [Default].
 * Accounts for Firefox's tabGroups.move index semantics when moving a 1-tab group
 * rightward vs. leftward.
 * @param {{
 *   cookieStoreId: string,
 *   containers: Array<{ cookieStoreId: string }>,
 *   tabs: Array<{ pinned?: boolean, groupId?: number, index: number }>,
 *   managedGroups: Map<string, number>,
 *   currentTabIndex?: number,
 *   orderMode?: string,
 * }} params
 * @returns {number}
 */
export function computeNewGroupInsertIndex({
  cookieStoreId,
  containers,
  tabs,
  managedGroups,
  currentTabIndex,
  orderMode = CONTAINER_GROUP_ORDER_FIREFOX,
}) {
  const sortedTabs = sortTabsByIndex(tabs);
  const pinnedCount = countPinnedTabs(sortedTabs);

  let rawTarget = pinnedCount;

  if (orderMode === CONTAINER_GROUP_ORDER_OLDEST_TAB) {
    if (managedGroups instanceof Map && managedGroups.size > 0) {
      const maxManagedIdx = findMaxManagedIndex(
        sortedTabs,
        new Set(managedGroups.values())
      );
      if (maxManagedIdx >= 0) {
        rawTarget = maxManagedIdx + 1;
      }
    }
  } else {
    const targetOrderIdx = Array.isArray(containers)
      ? containers.findIndex((c) => c.cookieStoreId === cookieStoreId)
      : -1;

    if (targetOrderIdx >= 0 && managedGroups instanceof Map) {
      let foundPreceding = false;
      for (let i = targetOrderIdx - 1; i >= 0; i -= 1) {
        const prevGroupId = managedGroups.get(containers[i].cookieStoreId);
        if (typeof prevGroupId !== "number") {
          continue;
        }
        const groupTabs = sortedTabs.filter(
          (t) => t.pinned !== true && t.groupId === prevGroupId
        );
        if (groupTabs.length > 0) {
          rawTarget = Math.max(...groupTabs.map((t) => t.index)) + 1;
          foundPreceding = true;
          break;
        }
      }

      if (!foundPreceding) {
        for (let i = targetOrderIdx + 1; i < containers.length; i += 1) {
          const nextGroupId = managedGroups.get(containers[i].cookieStoreId);
          if (typeof nextGroupId !== "number") {
            continue;
          }
          const groupTabs = sortedTabs.filter(
            (t) => t.pinned !== true && t.groupId === nextGroupId
          );
          if (groupTabs.length > 0) {
            rawTarget = Math.min(...groupTabs.map((t) => t.index));
            break;
          }
        }
      }
    }
  }

  if (typeof currentTabIndex === "number" && currentTabIndex < rawTarget) {
    return Math.max(pinnedCount, rawTarget - 1);
  }
  return Math.max(pinnedCount, rawTarget);
}

/**
 * Compute the target index to move a Default tab so it sits in the Default
 * section after all pinned tabs and managed container groups.
 * Returns null if the tab is already in the Default section.
 * @param {{
 *   tabs: Array<{ pinned?: boolean, groupId?: number, index: number }>,
 *   managedGroupIds: Set<number>,
 *   currentTabIndex?: number,
 * }} params
 * @returns {number | null}
 */
export function computeDefaultTabInsertIndex({
  tabs,
  managedGroupIds,
  currentTabIndex,
}) {
  const sortedTabs = sortTabsByIndex(tabs);
  const pinnedCount = countPinnedTabs(sortedTabs);
  const maxManagedIdx =
    managedGroupIds instanceof Set
      ? findMaxManagedIndex(sortedTabs, managedGroupIds)
      : -1;

  if (maxManagedIdx < 0) {
    if (typeof currentTabIndex === "number") {
      return currentTabIndex >= pinnedCount ? null : pinnedCount;
    }
    return pinnedCount;
  }

  const rawTarget = Math.max(pinnedCount, maxManagedIdx + 1);
  if (typeof currentTabIndex === "number") {
    if (currentTabIndex >= rawTarget) {
      return null;
    }
    return Math.max(pinnedCount, rawTarget - 1);
  }
  return rawTarget;
}
