import { reorderContainersList } from "../lib/containers.js";

const REORDER_ERROR_MESSAGE = "Couldn\u2019t save the new container order. Try again.";

/**
 * Coordinate container list reordering, optimistic UI updates, live announcements,
 * and native persistence/rollback for the picker controller.
 * @param {{
 *   client: {
 *     canReorder: boolean,
 *     isSettled: () => boolean,
 *     reorderContainer: (cookieStoreId: string, targetIndex: number) => Promise<{ ok: boolean }>,
 *     reloadContainers: () => Promise<Array<object> | null>,
 *   },
 *   announcer: { announceImmediate: (text: string) => void },
 *   getState: () => {
 *     allContainers: Array<object>,
 *     filteredContainers: Array<object>,
 *     activeIndex: number,
 *     unavailableReason: string | null,
 *     destroyed: boolean,
 *     hasQuery: boolean,
 *   },
 *   applyReorderedState: (nextContainers: Array<object>, nextActiveIndex: number) => void,
 *   onRollback: (restoredContainers: Array<object>, preferredCookieStoreId: string | null) => void,
 *   setErrorMessage: (message: string) => void,
 *   focusSearchInput: () => void,
 *   animateDomMove: (fromIndex: number, targetIndex: number) => void,
 *   syncItemIndices: (activeIndex: number, options?: { scroll?: boolean }) => void,
 * }} deps
 */
export function createReorderCoordinator({
  client,
  announcer,
  getState,
  applyReorderedState,
  onRollback,
  setErrorMessage,
  focusSearchInput,
  animateDomMove,
  syncItemIndices,
}) {
  function getReorderableCount(containers) {
    return containers.filter((c) => !c.isDefault).length;
  }

  function canReorder(hasQuery) {
    const { unavailableReason, allContainers } = getState();
    return (
      !hasQuery &&
      !unavailableReason &&
      !client.isSettled() &&
      client.canReorder &&
      getReorderableCount(allContainers) >= 2
    );
  }

  async function persistContainerOrder(cookieStoreId, targetIndex, previousContainers) {
    const saveResult = await client.reorderContainer(cookieStoreId, targetIndex);
    const { destroyed, filteredContainers, activeIndex, unavailableReason } =
      getState();
    if (saveResult.ok || destroyed || client.isSettled()) {
      return;
    }

    const activeCookieStoreId = filteredContainers[activeIndex]?.cookieStoreId ?? null;
    const fresh = await client.reloadContainers();
    if (!unavailableReason) {
      onRollback(fresh ?? previousContainers, activeCookieStoreId);
    }
    setErrorMessage(REORDER_ERROR_MESSAGE);
    announcer.announceImmediate(REORDER_ERROR_MESSAGE);
  }

  function commitReorder(fromIndex, toIndex, { animateDom = false } = {}) {
    const { hasQuery, allContainers } = getState();
    if (!canReorder(hasQuery)) {
      return false;
    }

    const result = reorderContainersList(allContainers, fromIndex, toIndex);
    if (!result.moved || !result.cookieStoreId) {
      return false;
    }

    const previousContainers = allContainers.slice();
    const movedContainer = allContainers[fromIndex];
    if (animateDom) {
      animateDomMove(result.fromIndex, result.toIndex);
    }

    applyReorderedState(result.containers, result.toIndex);
    syncItemIndices(result.toIndex, { scroll: false });

    setErrorMessage("");
    announcer.announceImmediate(
      `Moved ${movedContainer?.name ?? "container"} to position ${result.toIndex + 1} of ${getReorderableCount(allContainers)}`
    );
    focusSearchInput();

    void persistContainerOrder(
      result.cookieStoreId,
      result.toIndex,
      previousContainers
    );
    return true;
  }

  function handleKeyboardReorder(delta) {
    const { hasQuery, filteredContainers, activeIndex, allContainers } = getState();
    if (!canReorder(hasQuery)) {
      return false;
    }
    const active = filteredContainers[activeIndex];
    if (!active || active.isDefault) {
      return false;
    }
    const maxIndex = getReorderableCount(allContainers) - 1;
    const targetIndex = Math.max(0, Math.min(activeIndex + delta, maxIndex));
    return commitReorder(activeIndex, targetIndex, { animateDom: true });
  }

  return {
    canReorder,
    commitReorder,
    handleKeyboardReorder,
  };
}
