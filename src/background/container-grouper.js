import {
  computeDefaultTabInsertIndex,
  computeGroupModifiedState,
  computeNewGroupInsertIndex,
  formatContainerGroupTitle,
  isContainerCookieStoreId,
  isContainerGroupTitleMatch,
  orderContainersForWindow,
} from "../lib/container-grouping.js";
import {
  DEFAULT_COOKIE_STORE_ID,
  getAvailableContainers,
  mapContainerColorToTabGroupColor,
} from "../lib/containers.js";
import { CONTAINER_GROUP_ORDER_FIREFOX } from "../lib/settings.js";
import { getEffectiveTabUrl } from "../lib/tab-detection.js";
import { isOwnPickerUrl } from "./browser-actions.js";

export const SESSION_STORAGE_KEY = "_containerGrouperState";

/**
 * Manage container-backed native Firefox tab groups per window.
 * Maintains [Pinned] -> [Container groups] -> [Default]
 * while tolerating manual user drags and marking affected group titles with "*".
 * @param {object} browserApi
 * @param {{
 *   isEnabled?: () => boolean,
 *   getOrderMode?: () => string,
 *   isOwnTab?: (tab: object) => boolean,
 * }} [deps]
 */
export function createContainerGrouper(browserApi, deps = {}) {
  const isEnabled = deps.isEnabled ?? (() => true);
  const getOrderMode =
    deps.getOrderMode ?? (() => CONTAINER_GROUP_ORDER_FIREFOX);
  const isOwnTab =
    deps.isOwnTab ??
    ((tab) =>
      isOwnPickerUrl(browserApi?.runtime, getEffectiveTabUrl(tab)) ||
      isOwnPickerUrl(browserApi?.runtime, tab?.url) ||
      isOwnPickerUrl(browserApi?.runtime, tab?.pendingUrl));

  const managedByWindow = new Map();
  const windowQueues = new Map();
  const internalOpDepth = new Map();
  const tabCreatedOrder = new Map();
  let nextCreatedSeq = 1;
  let sessionInitialized = false;

  /**
   * Record a tab's creation sequence synchronously if not already tracked.
   * @param {{ id?: number }} tab
   */
  function trackTabCreated(tab) {
    if (typeof tab?.id !== "number") {
      return;
    }
    if (!tabCreatedOrder.has(tab.id)) {
      tabCreatedOrder.set(tab.id, nextCreatedSeq++);
    }
  }

  /**
   * Remove creation-order tracking for a closed tab.
   * @param {number} tabId
   */
  function forgetTab(tabId) {
    if (typeof tabId === "number") {
      tabCreatedOrder.delete(tabId);
    }
  }

  function seedTabCreationOrder(tabs) {
    if (!Array.isArray(tabs) || tabs.length === 0) {
      return;
    }
    const sortedById = [...tabs]
      .filter((t) => typeof t?.id === "number" && !tabCreatedOrder.has(t.id))
      .sort((a, b) => a.id - b.id);
    for (const tab of sortedById) {
      tabCreatedOrder.set(tab.id, nextCreatedSeq++);
    }
  }

  function isSupported() {
    return (
      typeof browserApi?.tabGroups?.query === "function" &&
      typeof browserApi?.tabGroups?.update === "function" &&
      typeof browserApi?.tabGroups?.move === "function" &&
      typeof browserApi?.tabs?.group === "function" &&
      typeof browserApi?.tabs?.ungroup === "function" &&
      typeof browserApi?.tabs?.query === "function" &&
      typeof browserApi?.tabs?.move === "function"
    );
  }

  function getOrCreateWindowMap(windowId) {
    let map = managedByWindow.get(windowId);
    if (!map) {
      map = new Map();
      managedByWindow.set(windowId, map);
    }
    return map;
  }

  function enqueueWindow(windowId, task) {
    if (typeof windowId !== "number" || !isSupported()) {
      return Promise.resolve();
    }
    const prev = windowQueues.get(windowId) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(task)
      .catch(() => {});
    windowQueues.set(windowId, next);
    return next.finally(() => {
      if (windowQueues.get(windowId) === next) {
        windowQueues.delete(windowId);
      }
    });
  }

  async function runInternalOp(windowId, fn) {
    const prev = internalOpDepth.get(windowId) ?? 0;
    internalOpDepth.set(windowId, prev + 1);
    try {
      return await fn();
    } finally {
      const current = internalOpDepth.get(windowId) ?? 1;
      if (current <= 1) {
        internalOpDepth.delete(windowId);
      } else {
        internalOpDepth.set(windowId, current - 1);
      }
    }
  }

  async function persistState() {
    const setSession = browserApi?.storage?.session?.set;
    if (typeof setSession !== "function") {
      return;
    }
    const byWindow = {};
    for (const [windowId, windowManaged] of managedByWindow.entries()) {
      if (windowManaged.size === 0) {
        continue;
      }
      const entries = {};
      for (const [cookieStoreId, groupId] of windowManaged.entries()) {
        entries[cookieStoreId] = groupId;
      }
      byWindow[String(windowId)] = entries;
    }
    const createdOrder = {};
    for (const [tabId, seq] of tabCreatedOrder.entries()) {
      createdOrder[String(tabId)] = seq;
    }
    try {
      await setSession.call(browserApi.storage.session, {
        [SESSION_STORAGE_KEY]: {
          sessionInitialized: true,
          byWindow,
          tabCreatedOrder: createdOrder,
          nextCreatedSeq,
        },
      });
    } catch {
      // Ignore session storage errors
    }
  }

  async function loadPersistedState() {
    const getSession = browserApi?.storage?.session?.get;
    if (typeof getSession !== "function") {
      return null;
    }
    try {
      const stored = await getSession.call(
        browserApi.storage.session,
        SESSION_STORAGE_KEY
      );
      return stored?.[SESSION_STORAGE_KEY] ?? null;
    } catch {
      return null;
    }
  }

  async function isNormalWindow(windowId) {
    if (typeof browserApi?.windows?.get !== "function") {
      return true;
    }
    try {
      const win = await browserApi.windows.get(windowId);
      return Boolean(win && win.type === "normal" && win.incognito !== true);
    } catch {
      return false;
    }
  }

  async function getOrderedContainers() {
    const { enabled, containers } = await getAvailableContainers(
      browserApi?.contextualIdentities
    );
    if (!enabled) {
      return [];
    }
    return containers.filter((c) => !c.isDefault && c.cookieStoreId);
  }

  function pruneWindowManaged(windowManaged, liveGroupIds) {
    let changed = false;
    for (const [cookieStoreId, groupId] of [...windowManaged.entries()]) {
      if (!liveGroupIds.has(groupId)) {
        windowManaged.delete(cookieStoreId);
        changed = true;
      }
    }
    return changed;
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

  async function syncLabelsInWindow(windowId, windowManaged, allTabs, liveGroups, containers) {
    const containerById = new Map(
      containers.map((c) => [c.cookieStoreId, c])
    );
    const groupById = new Map(liveGroups.map((g) => [g.id, g]));
    const unpinnedTabs = allTabs.filter((t) => t.pinned !== true);

    await runInternalOp(windowId, async () => {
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
        const expectedTitle = formatContainerGroupTitle(
          container.name,
          isModified
        );
        const expectedColor = mapContainerColorToTabGroupColor(container.color);

        if (
          liveGroup.title !== expectedTitle ||
          liveGroup.color !== expectedColor
        ) {
          await browserApi.tabGroups.update(groupId, {
            title: expectedTitle,
            color: expectedColor,
          });
        }
      }
    });
  }

  async function querySortedWindowTabs(windowId) {
    const tabs = await browserApi.tabs.query({ windowId });
    return [...tabs].sort((a, b) => a.index - b.index);
  }

  async function refreshWindowLabelsInternal(windowId) {
    if (!isEnabled() || !(await isNormalWindow(windowId))) {
      return;
    }
    const windowManaged = managedByWindow.get(windowId);
    if (!windowManaged || windowManaged.size === 0) {
      return;
    }

    const [allTabs, liveGroups, containers] = await Promise.all([
      querySortedWindowTabs(windowId),
      browserApi.tabGroups.query({ windowId }),
      getOrderedContainers(),
    ]);
    if (containers.length === 0) {
      return;
    }

    const liveGroupIds = new Set(liveGroups.map((g) => g.id));
    pruneWindowManaged(windowManaged, liveGroupIds);
    await syncLabelsInWindow(
      windowId,
      windowManaged,
      allTabs,
      liveGroups,
      containers
    );
    await persistState();
  }

  /**
   * Recompute modified (*) labels for all managed container groups in a window.
   * @param {number} windowId
   */
  function refreshModifiedLabels(windowId) {
    return enqueueWindow(windowId, () => refreshWindowLabelsInternal(windowId));
  }

  async function organizeWindowInternal(windowId) {
    if (!isEnabled() || !(await isNormalWindow(windowId))) {
      return;
    }

    const containers = await getOrderedContainers();
    if (containers.length === 0) {
      return;
    }

    const windowManaged = getOrCreateWindowMap(windowId);

    await runInternalOp(windowId, async () => {
      let [allTabs, liveGroups] = await Promise.all([
        querySortedWindowTabs(windowId),
        browserApi.tabGroups.query({ windowId }),
      ]);
      seedTabCreationOrder(allTabs);

      const liveGroupIds = new Set(liveGroups.map((g) => g.id));
      pruneWindowManaged(windowManaged, liveGroupIds);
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
        [allTabs, liveGroups] = await Promise.all([
          querySortedWindowTabs(windowId),
          browserApi.tabGroups.query({ windowId }),
        ]);
        pruneWindowManaged(windowManaged, new Set(liveGroups.map((g) => g.id)));
      }

      const orderedContainers = orderContainersForWindow({
        containers,
        unpinnedTabs: allTabs.filter((t) => t.pinned !== true && !isOwnTab(t)),
        orderMode: getOrderMode(),
        tabCreationOrder: tabCreatedOrder,
      });

      const pinnedCount = allTabs.filter((t) => t.pinned === true).length;
      let cursor = pinnedCount;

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
          [allTabs, liveGroups] = await Promise.all([
            querySortedWindowTabs(windowId),
            browserApi.tabGroups.query({ windowId }),
          ]);
        }

        const liveGroup = liveGroups.find((g) => g.id === groupId);
        const expectedTitle = formatContainerGroupTitle(container.name, false);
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

        const groupTabIndices = allTabs
          .filter((t) => t.pinned !== true && t.groupId === groupId)
          .map((t) => t.index);
        if (groupTabIndices.length > 0) {
          const leftmostIndex = Math.min(...groupTabIndices);
          if (leftmostIndex !== cursor) {
            await browserApi.tabGroups.move(groupId, { index: cursor });
            allTabs = await querySortedWindowTabs(windowId);
          }
        }

        cursor += containerTabs.length;
      }
    });

    await persistState();
  }

  /**
   * Sort and regroup all tabs in a single normal window cleanly, clearing "*".
   * @param {number} windowId
   */
  function organizeWindow(windowId) {
    return enqueueWindow(windowId, () => organizeWindowInternal(windowId));
  }

  async function getNormalWindowIds() {
    if (typeof browserApi?.windows?.getAll !== "function") {
      return [...managedByWindow.keys()];
    }
    try {
      const windows = await browserApi.windows.getAll({
        windowTypes: ["normal"],
      });
      return windows
        .filter((w) => w && w.type === "normal" && w.incognito !== true)
        .map((w) => w.id);
    } catch {
      return [];
    }
  }

  /**
   * Organize all currently open normal windows.
   */
  async function organizeAllWindows() {
    if (!isSupported() || !isEnabled()) {
      return;
    }
    const windowIds = await getNormalWindowIds();
    await Promise.all(windowIds.map((id) => organizeWindow(id)));
  }

  async function placeTabInternal(tabId, windowId) {
    if (!isEnabled() || !(await isNormalWindow(windowId))) {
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

    trackTabCreated(tab);

    const containers = await getOrderedContainers();
    if (containers.length === 0) {
      return;
    }

    const windowManaged = getOrCreateWindowMap(windowId);

    await runInternalOp(windowId, async () => {
      let [allTabs, liveGroups] = await Promise.all([
        querySortedWindowTabs(windowId),
        browserApi.tabGroups.query({ windowId }),
      ]);

      const liveGroupIds = new Set(liveGroups.map((g) => g.id));
      pruneWindowManaged(windowManaged, liveGroupIds);

      if (isContainerCookieStoreId(tab.cookieStoreId)) {
        const container = containers.find(
          (c) => c.cookieStoreId === tab.cookieStoreId
        );
        if (!container) {
          return;
        }

        const existingGroupId = windowManaged.get(tab.cookieStoreId);
        if (typeof existingGroupId === "number" && liveGroupIds.has(existingGroupId)) {
          if (tab.groupId !== existingGroupId) {
            await browserApi.tabs.group({
              groupId: existingGroupId,
              tabIds: [tab.id],
            });
          }
        } else {
          const newGroupId = await browserApi.tabs.group({
            createProperties: { windowId },
            tabIds: [tab.id],
          });
          windowManaged.set(tab.cookieStoreId, newGroupId);
          await browserApi.tabGroups.update(newGroupId, {
            title: formatContainerGroupTitle(container.name, false),
            color: mapContainerColorToTabGroupColor(container.color),
          });

          const freshTabs = await querySortedWindowTabs(windowId);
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
        }
      } else {
        const managedGroupIds = new Set(windowManaged.values());
        if (managedGroupIds.has(tab.groupId)) {
          await browserApi.tabs.ungroup([tab.id]);
          allTabs = await querySortedWindowTabs(windowId);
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
      }
    });

    await refreshWindowLabelsInternal(windowId);
  }

  /**
   * Place a newly created tab into its container group or Default section.
   * @param {object} tab
   */
  function handleTabCreated(tab) {
    trackTabCreated(tab);
    if (
      !isSupported() ||
      !isEnabled() ||
      !tab ||
      typeof tab.id !== "number" ||
      typeof tab.windowId !== "number" ||
      tab.pinned === true ||
      tab.incognito === true ||
      isOwnTab(tab)
    ) {
      return Promise.resolve();
    }
    return enqueueWindow(tab.windowId, () =>
      placeTabInternal(tab.id, tab.windowId)
    );
  }

  /**
   * React to unpinning, pinning, and manual tab-group drags on existing tabs.
   * @param {number} tabId
   * @param {object} changeInfo
   * @param {object} updatedTab
   */
  function handleTabUpdated(tabId, changeInfo, updatedTab) {
    if (
      !isSupported() ||
      !isEnabled() ||
      !updatedTab ||
      typeof updatedTab.windowId !== "number" ||
      updatedTab.incognito === true
    ) {
      return Promise.resolve();
    }

    if ((internalOpDepth.get(updatedTab.windowId) ?? 0) > 0) {
      return Promise.resolve();
    }

    if (changeInfo?.pinned === false) {
      if (isOwnTab(updatedTab)) {
        return Promise.resolve();
      }
      return enqueueWindow(updatedTab.windowId, () =>
        placeTabInternal(tabId, updatedTab.windowId)
      );
    }

    if (
      changeInfo?.pinned === true ||
      changeInfo?.groupId !== undefined
    ) {
      return refreshModifiedLabels(updatedTab.windowId);
    }

    return Promise.resolve();
  }

  /**
   * Recompute "*" labels when a tab closes in a window.
   * @param {number} tabId
   * @param {{ windowId?: number, isWindowClosing?: boolean }} [removeInfo]
   */
  function handleTabRemoved(tabId, removeInfo) {
    forgetTab(tabId);
    if (
      !isSupported() ||
      !isEnabled() ||
      removeInfo?.isWindowClosing === true ||
      typeof removeInfo?.windowId !== "number"
    ) {
      return Promise.resolve();
    }
    return refreshModifiedLabels(removeInfo.windowId);
  }

  /**
   * Recompute "*" labels in the source window when a tab is dragged out.
   * @param {number} tabId
   * @param {{ oldWindowId?: number }} [detachInfo]
   */
  function handleTabDetached(tabId, detachInfo) {
    if (
      !isSupported() ||
      !isEnabled() ||
      typeof detachInfo?.oldWindowId !== "number"
    ) {
      return Promise.resolve();
    }
    return refreshModifiedLabels(detachInfo.oldWindowId);
  }

  /**
   * Place a tab dragged into a window into that window's container group or Default section.
   * @param {number} tabId
   * @param {{ newWindowId?: number }} [attachInfo]
   */
  function handleTabAttached(tabId, attachInfo) {
    if (
      !isSupported() ||
      !isEnabled() ||
      typeof attachInfo?.newWindowId !== "number"
    ) {
      return Promise.resolve();
    }
    return enqueueWindow(attachInfo.newWindowId, () =>
      placeTabInternal(tabId, attachInfo.newWindowId)
    );
  }

  /**
   * Remove deleted group mappings and refresh remaining "*" labels in that window.
   * @param {{ id?: number, windowId?: number }} group
   */
  async function handleTabGroupRemoved(group) {
    if (!group || typeof group.windowId !== "number") {
      return;
    }
    const windowManaged = managedByWindow.get(group.windowId);
    if (windowManaged) {
      let removed = false;
      for (const [cookieStoreId, groupId] of [...windowManaged.entries()]) {
        if (groupId === group.id) {
          windowManaged.delete(cookieStoreId);
          removed = true;
        }
      }
      if (removed) {
        await persistState();
      }
    }
    if (isSupported() && isEnabled()) {
      await refreshModifiedLabels(group.windowId);
    }
  }

  /**
   * Clean up per-window state when a window closes.
   * @param {number} windowId
   */
  async function handleWindowRemoved(windowId) {
    if (typeof windowId !== "number") {
      return;
    }
    managedByWindow.delete(windowId);
    windowQueues.delete(windowId);
    internalOpDepth.delete(windowId);
    await persistState();
  }

  /**
   * Sync group labels and colors across all windows when a container is edited.
   */
  async function handleContainerUpdated() {
    if (!isSupported() || !isEnabled()) {
      return;
    }
    const windowIds = [...managedByWindow.keys()];
    await Promise.all(windowIds.map((id) => refreshModifiedLabels(id)));
  }

  /**
   * Remove stale container mappings when a container is deleted in Firefox.
   * @param {{ contextualIdentity?: { cookieStoreId?: string } }} changeInfo
   */
  async function handleContainerRemoved(changeInfo) {
    const cookieStoreId = changeInfo?.contextualIdentity?.cookieStoreId;
    if (!cookieStoreId) {
      return;
    }
    let changed = false;
    for (const windowManaged of managedByWindow.values()) {
      if (windowManaged.delete(cookieStoreId)) {
        changed = true;
      }
    }
    if (changed) {
      await persistState();
    }
  }

  /**
   * Ungroup all extension-managed container groups across windows while leaving
   * manual user Tab Groups on Default tabs untouched.
   */
  async function ungroupAllManagedGroups() {
    if (!isSupported()) {
      managedByWindow.clear();
      return;
    }

    const entries = [...managedByWindow.entries()];
    await Promise.all(
      entries.map(([windowId, windowManaged]) =>
        enqueueWindow(windowId, async () => {
          const managedGroupIds = new Set(windowManaged.values());
          windowManaged.clear();
          if (managedGroupIds.size === 0) {
            return;
          }
          await runInternalOp(windowId, async () => {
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

    managedByWindow.clear();
    await persistState();
  }

  /**
   * Initialize from session storage on MV3 wake-up or perform first-run organization.
   */
  async function init() {
    if (!isSupported()) {
      return;
    }

    const persisted = await loadPersistedState();
    if (persisted?.sessionInitialized === true) {
      sessionInitialized = true;
      managedByWindow.clear();
      tabCreatedOrder.clear();
      const persistedOrder = persisted.tabCreatedOrder ?? {};
      let maxSeq =
        typeof persisted.nextCreatedSeq === "number" &&
        persisted.nextCreatedSeq > 0
          ? persisted.nextCreatedSeq
          : 1;
      for (const [tabKey, seq] of Object.entries(persistedOrder)) {
        const tabId = Number(tabKey);
        if (Number.isFinite(tabId) && typeof seq === "number") {
          tabCreatedOrder.set(tabId, seq);
          if (seq >= maxSeq) {
            maxSeq = seq + 1;
          }
        }
      }
      nextCreatedSeq = maxSeq;

      const byWindow = persisted.byWindow ?? {};
      for (const [winKey, entries] of Object.entries(byWindow)) {
        const windowId = Number(winKey);
        if (!Number.isFinite(windowId) || !entries || typeof entries !== "object") {
          continue;
        }
        const map = getOrCreateWindowMap(windowId);
        for (const [cookieStoreId, groupId] of Object.entries(entries)) {
          if (
            isContainerCookieStoreId(cookieStoreId) &&
            typeof groupId === "number"
          ) {
            map.set(cookieStoreId, groupId);
          }
        }
      }

      const liveTabs = await browserApi.tabs.query({});
      const liveTabIdSet = new Set(liveTabs.map((t) => t.id));
      for (const tabId of [...tabCreatedOrder.keys()]) {
        if (!liveTabIdSet.has(tabId)) {
          tabCreatedOrder.delete(tabId);
        }
      }
      seedTabCreationOrder(liveTabs);

      if (isEnabled()) {
        const liveGroups = await browserApi.tabGroups.query({});
        const liveByWindow = new Map();
        for (const group of liveGroups) {
          let set = liveByWindow.get(group.windowId);
          if (!set) {
            set = new Set();
            liveByWindow.set(group.windowId, set);
          }
          set.add(group.id);
        }
        for (const [windowId, windowManaged] of managedByWindow.entries()) {
          pruneWindowManaged(
            windowManaged,
            liveByWindow.get(windowId) ?? new Set()
          );
        }
        const windowIds = [...managedByWindow.keys()];
        await Promise.all(windowIds.map((id) => refreshModifiedLabels(id)));
      }
      return;
    }

    sessionInitialized = true;
    seedTabCreationOrder(await browserApi.tabs.query({}));
    if (isEnabled()) {
      await organizeAllWindows();
    } else {
      await persistState();
    }
  }

  function destroy() {
    managedByWindow.clear();
    windowQueues.clear();
    internalOpDepth.clear();
    tabCreatedOrder.clear();
  }

  return {
    init,
    trackTabCreated,
    forgetTab,
    organizeWindow,
    organizeAllWindows,
    refreshModifiedLabels,
    ungroupAllManagedGroups,
    handleTabCreated,
    handleTabUpdated,
    handleTabRemoved,
    handleTabDetached,
    handleTabAttached,
    handleTabGroupRemoved,
    handleWindowRemoved,
    handleContainerUpdated,
    handleContainerRemoved,
    getManagedGroupsSnapshot: () => {
      const out = {};
      for (const [windowId, map] of managedByWindow.entries()) {
        out[windowId] = new Map(map);
      }
      return out;
    },
    isSessionInitialized: () => sessionInitialized,
    destroy,
  };
}

export { DEFAULT_COOKIE_STORE_ID };
