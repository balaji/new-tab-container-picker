import { DEFAULT_COOKIE_STORE_ID } from "../lib/containers.js";
import { CONTAINER_GROUP_ORDER_FIREFOX } from "../lib/settings.js";
import { getEffectiveTabUrl } from "../lib/tab-detection.js";
import { isOwnPickerUrl } from "./browser-actions.js";
import { ContainerGroupState, SESSION_STORAGE_KEY } from "./grouping/group-state.js";
import { createWindowOrganizer } from "./grouping/window-organizer.js";
import {
  WindowQueue,
  getNormalWindowIds,
  isTabGroupsSupported,
} from "./grouping/window-queue.js";

/**
 * Manage container-backed native Firefox tab groups per window.
 * Maintains [Pinned] -> [Container groups] -> [Default]
 * while tolerating manual user drags and marking affected group titles with "*".
 * @param {object} browserApi
 * @param {{
 *   isEnabled?: () => boolean,
 *   getOrderMode?: () => string,
 *   isOwnTab?: (tab: object) => boolean,
 *   debugLog?: (event: string, data?: Record<string, unknown>) => void,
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

  const state = new ContainerGroupState(browserApi);
  const queue = new WindowQueue(deps.debugLog);
  const organizer = createWindowOrganizer({
    browserApi,
    state,
    queue,
    isEnabled,
    getOrderMode,
    isOwnTab,
  });

  function enqueueWindowIfSupported(windowId, task) {
    if (!isTabGroupsSupported(browserApi)) {
      return Promise.resolve();
    }
    return queue.enqueue(windowId, task);
  }

  /**
   * Recompute modified (*) labels for all managed container groups in a window.
   * @param {number} windowId
   */
  function refreshModifiedLabels(windowId) {
    return enqueueWindowIfSupported(windowId, () =>
      organizer.refreshWindowLabelsInternal(windowId)
    );
  }

  /**
   * Sort and regroup all tabs in a single normal window cleanly, clearing "*".
   * @param {number} windowId
   */
  function organizeWindow(windowId) {
    return enqueueWindowIfSupported(windowId, () =>
      organizer.organizeWindowInternal(windowId)
    );
  }

  /**
   * Organize all currently open normal windows.
   */
  async function organizeAllWindows() {
    if (!isTabGroupsSupported(browserApi) || !isEnabled()) {
      return;
    }
    const windowIds = await getNormalWindowIds(browserApi, state.getWindowIds());
    await Promise.all(windowIds.map((id) => organizeWindow(id)));
  }

  /**
   * Place a newly created tab into its container group or Default section.
   * @param {object} tab
   */
  function handleTabCreated(tab) {
    state.trackTabCreated(tab);
    if (
      !isTabGroupsSupported(browserApi) ||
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
    return queue.enqueue(tab.windowId, () =>
      organizer.placeTabInternal(tab.id, tab.windowId)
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
      !isTabGroupsSupported(browserApi) ||
      !isEnabled() ||
      !updatedTab ||
      typeof updatedTab.windowId !== "number" ||
      updatedTab.incognito === true
    ) {
      return Promise.resolve();
    }

    if (queue.isInInternalOp(updatedTab.windowId)) {
      return Promise.resolve();
    }

    if (changeInfo?.pinned === false) {
      if (isOwnTab(updatedTab)) {
        return Promise.resolve();
      }
      return queue.enqueue(updatedTab.windowId, () =>
        organizer.placeTabInternal(tabId, updatedTab.windowId)
      );
    }

    if (changeInfo?.pinned === true || changeInfo?.groupId !== undefined) {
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
    state.forgetTab(tabId);
    if (
      !isTabGroupsSupported(browserApi) ||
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
   * @param {number} _tabId
   * @param {{ oldWindowId?: number }} [detachInfo]
   */
  function handleTabDetached(_tabId, detachInfo) {
    if (
      !isTabGroupsSupported(browserApi) ||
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
      !isTabGroupsSupported(browserApi) ||
      !isEnabled() ||
      typeof attachInfo?.newWindowId !== "number"
    ) {
      return Promise.resolve();
    }
    return queue.enqueue(attachInfo.newWindowId, () =>
      organizer.placeTabInternal(tabId, attachInfo.newWindowId)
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
    if (state.removeGroupId(group.windowId, group.id)) {
      await state.persist();
    }
    if (isTabGroupsSupported(browserApi) && isEnabled()) {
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
    state.deleteWindow(windowId);
    queue.deleteWindow(windowId);
    await state.persist();
  }

  /**
   * Sync group labels and colors across all windows when a container is edited.
   */
  async function handleContainerUpdated() {
    if (!isTabGroupsSupported(browserApi) || !isEnabled()) {
      return;
    }
    await Promise.all(state.getWindowIds().map((id) => refreshModifiedLabels(id)));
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
    if (state.removeContainer(cookieStoreId)) {
      await state.persist();
    }
  }

  /**
   * Initialize from session storage on MV3 wake-up or perform first-run organization.
   */
  async function init() {
    if (!isTabGroupsSupported(browserApi)) {
      return;
    }

    const persisted = await state.loadPersisted();
    if (persisted?.sessionInitialized === true) {
      const windowIds = await state.hydrateFromPersisted(persisted, {
        isEnabled: isEnabled(),
      });
      await Promise.all(windowIds.map((id) => refreshModifiedLabels(id)));
      return;
    }

    state.markSessionInitialized();
    state.seedTabCreationOrder(await browserApi.tabs.query({}));
    if (isEnabled()) {
      await organizeAllWindows();
    } else {
      await state.persist();
    }
  }

  function destroy() {
    state.clear();
    queue.clear();
  }

  return {
    init,
    trackTabCreated: (tab) => state.trackTabCreated(tab),
    forgetTab: (tabId) => state.forgetTab(tabId),
    organizeWindow,
    organizeAllWindows,
    refreshModifiedLabels,
    ungroupAllManagedGroups: () => organizer.ungroupAllManagedGroups(),
    handleTabCreated,
    handleTabUpdated,
    handleTabRemoved,
    handleTabDetached,
    handleTabAttached,
    handleTabGroupRemoved,
    handleWindowRemoved,
    handleContainerUpdated,
    handleContainerRemoved,
    getManagedGroupsSnapshot: () => state.getSnapshot(),
    isSessionInitialized: () => state.sessionInitialized,
    destroy,
  };
}

export { DEFAULT_COOKIE_STORE_ID, SESSION_STORAGE_KEY };
