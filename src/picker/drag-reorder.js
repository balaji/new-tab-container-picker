import {
  applySiblingDisplacements,
  clampDragDeltaY,
  clearSiblingDisplacements,
  computeAutoScrollVelocity,
  computeListGap,
  computeTargetIndex,
  finishAnimations,
  moveNodeBefore,
} from "./drag-geometry.js";

const DRAG_ANIMATION_MS = 180;
const DRAG_EASING = "cubic-bezier(0.2, 0, 0, 1)";
const MAX_AUTOSCROLL_PX_PER_SEC = 520;
const CLICK_SUPPRESS_MS = 100;

export { moveNodeBefore };

/**
 * Manage pointer drag-and-drop reordering, live sibling displacement, auto-scroll,
 * Escape cancellation, and FLIP release/keyboard animations for the container list.
 * @param {{
 *   doc: Document,
 *   win: Window,
 *   listEl: HTMLElement,
 *   scrollEl?: HTMLElement | null,
 *   itemSelector?: string,
 *   listDraggingClass?: string,
 *   draggingClass?: string,
 *   settlingClass?: string,
 *   onCommitReorder?: (fromIndex: number, targetIndex: number) => void,
 *   onCancelDrag?: (containerName: string) => void,
 * }} deps
 */
export function createDragReorderController({
  doc,
  win,
  listEl,
  scrollEl = null,
  itemSelector = ".manage-item",
  listDraggingClass = "manage-container-list--dragging",
  draggingClass = "manage-item--dragging",
  settlingClass = "manage-item--settling",
  onCommitReorder,
  onCancelDrag,
}) {
  let activeDrag = null;
  let autoScrollRafId = null;
  let lastScrollFrameTs = 0;
  let suppressClickTimerId = null;
  let suppressClick = false;
  let settlingToken = 0;

  const scheduleTimeout =
    typeof win?.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
  const cancelTimeout =
    typeof win?.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;

  function getReorderableItems() {
    return listEl ? [...listEl.querySelectorAll(itemSelector)] : [];
  }

  function prefersReducedMotion() {
    return Boolean(win?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  }

  function captureVisualRects(items) {
    if (prefersReducedMotion()) {
      return null;
    }
    const rects = new Map();
    for (const el of items) {
      const rect = el.getBoundingClientRect?.();
      if (rect) {
        rects.set(el, rect);
      }
    }
    return rects;
  }

  function clearSuppressClickTimer() {
    if (suppressClickTimerId !== null) {
      cancelTimeout(suppressClickTimerId);
      suppressClickTimerId = null;
    }
    suppressClick = false;
  }

  function armSuppressClick() {
    clearSuppressClickTimer();
    suppressClick = true;
    suppressClickTimerId = scheduleTimeout(() => {
      suppressClickTimerId = null;
      suppressClick = false;
    }, CLICK_SUPPRESS_MS);
  }

  function stopAutoScroll() {
    if (autoScrollRafId !== null && typeof win?.cancelAnimationFrame === "function") {
      win.cancelAnimationFrame(autoScrollRafId);
    }
    autoScrollRafId = null;
    lastScrollFrameTs = 0;
  }

  function detachDragListeners(handleEl) {
    doc?.removeEventListener?.("pointermove", handlePointerMove);
    doc?.removeEventListener?.("pointerup", handlePointerUp);
    doc?.removeEventListener?.("pointercancel", handlePointerCancel);
    handleEl?.removeEventListener?.("lostpointercapture", handleLostPointerCapture);
  }

  function applyPointerMove(clientY) {
    if (!activeDrag) {
      return;
    }
    const scrollOffset = (scrollEl?.scrollTop ?? 0) - activeDrag.startScrollTop;
    const rawDeltaY = clientY - activeDrag.startClientY + scrollOffset;
    if (Math.abs(rawDeltaY) > 1) {
      activeDrag.pointerMoved = true;
    }

    const reorderableItems = getReorderableItems();
    const deltaY = clampDragDeltaY(rawDeltaY, reorderableItems, activeDrag.fromIndex);
    activeDrag.itemEl.style?.setProperty?.("translate", `0px ${deltaY}px`);

    const nextTarget = computeTargetIndex(
      activeDrag.startItemCenterY + deltaY,
      reorderableItems,
      activeDrag.fromIndex,
      activeDrag.gap
    );
    if (nextTarget !== activeDrag.targetIndex) {
      activeDrag.targetIndex = nextTarget;
      applySiblingDisplacements({
        reorderableItems,
        fromIndex: activeDrag.fromIndex,
        targetIndex: nextTarget,
        shiftDistance: activeDrag.shiftDistance,
      });
    }
  }

  function stepAutoScroll(ts) {
    if (!activeDrag || !scrollEl) {
      stopAutoScroll();
      return;
    }

    const dt =
      lastScrollFrameTs > 0 ? Math.min((ts - lastScrollFrameTs) / 1000, 0.05) : 0;
    const velocity = computeAutoScrollVelocity(
      scrollEl,
      activeDrag.lastClientY,
      activeDrag.itemEl.offsetHeight,
      MAX_AUTOSCROLL_PX_PER_SEC
    );
    if (velocity !== 0 && dt > 0) {
      const prevScrollTop = scrollEl.scrollTop;
      const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
      scrollEl.scrollTop = Math.max(
        0,
        Math.min(maxScroll, prevScrollTop + velocity * dt)
      );
      if (scrollEl.scrollTop !== prevScrollTop) {
        applyPointerMove(activeDrag.lastClientY);
      }
    }

    lastScrollFrameTs = ts;
    if (activeDrag && typeof win?.requestAnimationFrame === "function") {
      autoScrollRafId = win.requestAnimationFrame(stepAutoScroll);
    }
  }

  function flipAnimateElement(
    el,
    fromRect,
    { isDraggedItem = false, fromScale = false } = {}
  ) {
    if (
      !el ||
      !fromRect ||
      prefersReducedMotion() ||
      typeof el.animate !== "function"
    ) {
      return;
    }
    finishAnimations(el);
    const afterRect = el.getBoundingClientRect?.();
    if (!afterRect) {
      return;
    }
    const dx =
      fromRect.left +
      (fromRect.width ?? 0) / 2 -
      (afterRect.left + (afterRect.width ?? 0) / 2);
    const dy =
      fromRect.top +
      (fromRect.height ?? 0) / 2 -
      (afterRect.top + (afterRect.height ?? 0) / 2);
    if (!fromScale && Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) {
      return;
    }

    let token = 0;
    if (isDraggedItem) {
      el.classList?.toggle(settlingClass, true);
      token = ++settlingToken;
    }

    const keyframes = fromScale
      ? [
          { translate: `${dx}px ${dy}px`, scale: "1.02" },
          { translate: "0px 0px", scale: "1" },
        ]
      : [{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }];

    const anim = el.animate(keyframes, {
      duration: DRAG_ANIMATION_MS,
      easing: DRAG_EASING,
    });

    if (isDraggedItem) {
      const clearSettling = () => {
        if (token === settlingToken && activeDrag?.itemEl !== el) {
          el.classList?.toggle(settlingClass, false);
        }
      };
      if (anim?.finished && typeof anim.finished.then === "function") {
        anim.finished.then(clearSettling, clearSettling);
      } else if (anim && "onfinish" in anim) {
        anim.onfinish = clearSettling;
      } else {
        clearSettling();
      }
    }
  }

  function cleanupActiveDragState() {
    if (!activeDrag) {
      return null;
    }
    const drag = activeDrag;
    activeDrag = null;
    stopAutoScroll();
    detachDragListeners(drag.handleEl);

    try {
      if (drag.handleEl?.hasPointerCapture?.(drag.pointerId)) {
        drag.handleEl.releasePointerCapture?.(drag.pointerId);
      }
    } catch {
      // Ignore releasePointerCapture failures on synthetic/detached nodes
    }

    if (drag.savedTitle !== null) {
      drag.handleEl?.setAttribute?.("title", drag.savedTitle);
    }

    doc?.documentElement?.classList?.toggle("is-dragging-container", false);
    listEl?.classList?.toggle(listDraggingClass, false);
    drag.itemEl.classList?.toggle(draggingClass, false);
    return drag;
  }

  function handlePointerMove(event) {
    if (!activeDrag || (event.pointerId ?? 0) !== activeDrag.pointerId) {
      return;
    }
    activeDrag.lastClientY = event.clientY ?? activeDrag.lastClientY;
    applyPointerMove(activeDrag.lastClientY);
  }

  function handlePointerUp(event) {
    if (!activeDrag || (event.pointerId ?? 0) !== activeDrag.pointerId) {
      return;
    }
    const reorderableItems = getReorderableItems();
    const beforeRects = captureVisualRects(reorderableItems);
    const drag = cleanupActiveDragState();
    armSuppressClick();

    clearSiblingDisplacements(reorderableItems);
    drag.itemEl.style?.removeProperty?.("translate");

    if (drag.targetIndex !== drag.fromIndex) {
      animateMove(drag.fromIndex, drag.targetIndex, {
        beforeRects,
        draggedFromScale: true,
      });
      onCommitReorder?.(drag.fromIndex, drag.targetIndex);
      return;
    }

    if (drag.pointerMoved && beforeRects) {
      for (const el of reorderableItems) {
        flipAnimateElement(el, beforeRects.get(el), {
          isDraggedItem: el === drag.itemEl,
          fromScale: el === drag.itemEl,
        });
      }
    }
  }

  function handlePointerCancel(event) {
    if (!activeDrag || (event.pointerId ?? 0) !== activeDrag.pointerId) {
      return;
    }
    cancelActiveDrag({ announce: true });
  }

  function handleLostPointerCapture(event) {
    if (!activeDrag || (event.pointerId ?? 0) !== activeDrag.pointerId) {
      return;
    }
    cancelActiveDrag({ announce: false });
  }

  /**
   * Begin a pointer drag when the primary pointer presses a container's grab handle.
   * @param {PointerEvent} event
   * @param {HTMLElement} itemEl
   * @param {HTMLElement} handleEl
   */
  function handlePointerDown(event, itemEl, handleEl) {
    if (typeof event?.button === "number" && event.button !== 0) {
      return;
    }
    if (activeDrag !== null || !itemEl || !handleEl) {
      return;
    }

    const reorderableItems = getReorderableItems();
    const fromIndex = reorderableItems.indexOf(itemEl);
    if (fromIndex < 0 || reorderableItems.length < 2) {
      return;
    }

    event.preventDefault?.();
    event.stopPropagation?.();

    const pointerId = event.pointerId ?? 0;
    try {
      handleEl.setPointerCapture?.(pointerId);
    } catch {
      // Ignore setPointerCapture failures in non-browser test DOMs
    }

    for (const el of reorderableItems) {
      finishAnimations(el);
    }
    itemEl.classList?.toggle(settlingClass, false);
    settlingToken += 1;

    const gap = computeListGap(reorderableItems);
    const shiftDistance = (itemEl.offsetHeight ?? 0) + gap;
    const savedTitle = handleEl.getAttribute?.("title") ?? null;
    if (savedTitle !== null) {
      handleEl.removeAttribute?.("title");
    }

    activeDrag = {
      pointerId,
      itemEl,
      handleEl,
      savedTitle,
      cookieStoreId: itemEl.dataset?.cookieStoreId ?? "",
      containerName: itemEl.dataset?.containerName ?? "",
      fromIndex,
      targetIndex: fromIndex,
      startClientY: event.clientY ?? 0,
      lastClientY: event.clientY ?? 0,
      startScrollTop: scrollEl?.scrollTop ?? 0,
      startItemCenterY: (itemEl.offsetTop ?? 0) + (itemEl.offsetHeight ?? 0) / 2,
      gap,
      shiftDistance,
      pointerMoved: false,
    };

    doc?.documentElement?.classList?.toggle("is-dragging-container", true);
    listEl?.classList?.toggle(listDraggingClass, true);
    itemEl.classList?.toggle(draggingClass, true);

    doc?.addEventListener?.("pointermove", handlePointerMove);
    doc?.addEventListener?.("pointerup", handlePointerUp);
    doc?.addEventListener?.("pointercancel", handlePointerCancel);
    handleEl.addEventListener?.("lostpointercapture", handleLostPointerCapture);

    if (scrollEl && typeof win?.requestAnimationFrame === "function") {
      lastScrollFrameTs = 0;
      autoScrollRafId = win.requestAnimationFrame(stepAutoScroll);
    }
  }

  /**
   * Move a non-default container row in the DOM and FLIP-animate affected rows.
   * @param {number} fromIndex
   * @param {number} targetIndex
   * @param {{ beforeRects?: Map<HTMLElement, DOMRect> | null, draggedFromScale?: boolean }} [options]
   * @returns {boolean}
   */
  function animateMove(
    fromIndex,
    targetIndex,
    { beforeRects = null, draggedFromScale = false } = {}
  ) {
    const reorderableItems = getReorderableItems();
    if (
      fromIndex < 0 ||
      fromIndex >= reorderableItems.length ||
      targetIndex < 0 ||
      targetIndex >= reorderableItems.length ||
      fromIndex === targetIndex
    ) {
      return false;
    }

    const itemEl = reorderableItems[fromIndex];
    const otherItems = reorderableItems.filter((_, idx) => idx !== fromIndex);
    const referenceNode =
      targetIndex < otherItems.length ? otherItems[targetIndex] : null;

    const reducedMotion = prefersReducedMotion();
    let rects = beforeRects;
    if (!reducedMotion && !rects) {
      rects = new Map();
      for (const el of reorderableItems) {
        finishAnimations(el);
        const rect = el.getBoundingClientRect?.();
        if (rect) {
          rects.set(el, rect);
        }
      }
    }

    clearSiblingDisplacements(reorderableItems);
    moveNodeBefore(listEl, itemEl, referenceNode);
    itemEl.scrollIntoView?.({ block: "nearest", inline: "nearest" });

    if (!reducedMotion && rects) {
      for (const el of reorderableItems) {
        flipAnimateElement(el, rects.get(el), {
          isDraggedItem: el === itemEl,
          fromScale: el === itemEl && draggedFromScale,
        });
      }
    }

    return true;
  }

  /**
   * Cancel an active drag without altering DOM order and animate rows back to their slots.
   * @param {{ announce?: boolean }} [options]
   * @returns {boolean}
   */
  function cancelActiveDrag({ announce = true } = {}) {
    if (!activeDrag) {
      return false;
    }
    const reorderableItems = getReorderableItems();
    const beforeRects = captureVisualRects(reorderableItems);
    const drag = cleanupActiveDragState();

    clearSiblingDisplacements(reorderableItems);
    drag.itemEl.style?.removeProperty?.("translate");
    drag.itemEl.scrollIntoView?.({ block: "nearest", inline: "nearest" });

    if (drag.pointerMoved && beforeRects) {
      for (const el of reorderableItems) {
        flipAnimateElement(el, beforeRects.get(el), {
          isDraggedItem: el === drag.itemEl,
          fromScale: el === drag.itemEl,
        });
      }
    }
    if (announce) {
      onCancelDrag?.(drag.containerName);
    }
    return true;
  }

  function destroy() {
    cancelActiveDrag({ announce: false });
    clearSuppressClickTimer();
    listEl?.classList?.toggle(listDraggingClass, false);
    clearSiblingDisplacements(getReorderableItems());
  }

  return {
    handlePointerDown,
    animateMove,
    cancelActiveDrag,
    isDragging: () => activeDrag !== null,
    shouldSuppressClick: () => suppressClick,
    destroy,
  };
}
