import { reorderContainersList } from "../lib/containers.js";

const REORDER_ERROR_MESSAGE = "Couldn\u2019t save the new container order. Try again.";

/**
 * Coordinate container list reordering, optimistic UI updates, live announcements,
 * and native persistence/rollback for the Manage Containers view.
 * @param {{
 *   client: {
 *     canReorder: boolean,
 *     reorderContainer: (cookieStoreId: string, targetIndex: number) => Promise<{ ok: boolean }>,
 *     reloadContainers: (options?: { allowEmpty?: boolean }) => Promise<Array<object> | null>,
 *   },
 *   announcer: { announceImmediate: (text: string) => void },
 *   getState: () => {
 *     containers: Array<object>,
 *     isManageListOpen: boolean,
 *     mutating: boolean,
 *     destroyed: boolean,
 *   },
 *   onContainersReordered: (nextContainers: Array<object>) => void,
 *   onRollback: (restoredContainers: Array<object>, movedCookieStoreId: string) => void,
 *   setErrorMessage: (message: string) => void,
 *   animateDomMove: (fromIndex: number, targetIndex: number) => void,
 * }} deps
 */
export function createReorderCoordinator({
  client,
  announcer,
  getState,
  onContainersReordered,
  onRollback,
  setErrorMessage,
  animateDomMove,
}) {
  function getReorderableCount(containers) {
    return containers.filter((c) => !c.isDefault).length;
  }

  function canReorder() {
    const { containers, isManageListOpen, mutating, destroyed } = getState();
    return (
      !destroyed &&
      !mutating &&
      isManageListOpen &&
      client.canReorder &&
      getReorderableCount(containers) >= 2
    );
  }

  async function persistContainerOrder(cookieStoreId, targetIndex, previousContainers) {
    const saveResult = await client.reorderContainer(cookieStoreId, targetIndex);
    if (saveResult.ok || getState().destroyed) {
      return;
    }

    const fresh = await client.reloadContainers({ allowEmpty: true });
    if (getState().destroyed) {
      return;
    }
    onRollback(fresh ?? previousContainers, cookieStoreId);
    setErrorMessage(REORDER_ERROR_MESSAGE);
    announcer.announceImmediate(REORDER_ERROR_MESSAGE);
  }

  function commitReorder(
    fromIndex,
    toIndex,
    { animateDom = false, restoreFocusEl = null } = {}
  ) {
    const { containers } = getState();
    if (!canReorder()) {
      return false;
    }

    const result = reorderContainersList(containers, fromIndex, toIndex);
    if (!result.moved || !result.cookieStoreId) {
      return false;
    }

    const previousContainers = containers.slice();
    const movedContainer = containers[fromIndex];
    if (animateDom) {
      animateDomMove(result.fromIndex, result.toIndex);
    }
    if (restoreFocusEl) {
      restoreFocusEl.focus?.({ preventScroll: true });
    }

    onContainersReordered(result.containers);

    setErrorMessage("");
    announcer.announceImmediate(
      `Moved ${movedContainer?.name ?? "container"} to position ${result.toIndex + 1} of ${getReorderableCount(containers)}`
    );

    void persistContainerOrder(
      result.cookieStoreId,
      result.toIndex,
      previousContainers
    );
    return true;
  }

  function handleKeyboardReorder(itemEl, delta, focusEl = null) {
    const { containers } = getState();
    if (!canReorder()) {
      return false;
    }
    const cookieStoreId = itemEl?.dataset?.cookieStoreId;
    if (!cookieStoreId) {
      return false;
    }
    const fromIndex = containers.findIndex(
      (c) => c.cookieStoreId === cookieStoreId && !c.isDefault
    );
    if (fromIndex < 0) {
      return false;
    }
    const maxIndex = getReorderableCount(containers) - 1;
    const targetIndex = Math.max(0, Math.min(fromIndex + delta, maxIndex));
    return commitReorder(fromIndex, targetIndex, {
      animateDom: true,
      restoreFocusEl: focusEl,
    });
  }

  return {
    canReorder,
    commitReorder,
    handleKeyboardReorder,
  };
}
