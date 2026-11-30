/**
 * Move an existing node atomically using Element.prototype.moveBefore when available,
 * falling back to referenceNode.before(node) or parent.append(node).
 * @param {Element} parent
 * @param {Element} node
 * @param {Element | null} referenceNode
 */
export function moveNodeBefore(parent, node, referenceNode) {
  if (!parent || !node) {
    return;
  }
  if (typeof parent.moveBefore === "function") {
    parent.moveBefore(node, referenceNode ?? null);
    return;
  }
  if (referenceNode && typeof referenceNode.before === "function") {
    referenceNode.before(node);
    return;
  }
  parent.append?.(node);
}

/**
 * Finish any active Web Animations running on an element so layout measurements are accurate.
 * @param {Element | null | undefined} el
 */
export function finishAnimations(el) {
  const animations = el?.getAnimations?.();
  if (Array.isArray(animations)) {
    for (const animation of animations) {
      animation.finish?.();
    }
  }
}

/**
 * Measure the vertical gap (in px) between consecutive reorderable rows.
 * @param {Array<HTMLElement>} reorderableItems
 * @returns {number}
 */
export function computeListGap(reorderableItems) {
  if (!Array.isArray(reorderableItems) || reorderableItems.length < 2) {
    return 0;
  }
  const first = reorderableItems[0];
  const second = reorderableItems[1];
  const firstBottom = (first?.offsetTop ?? 0) + (first?.offsetHeight ?? 0);
  return Math.max(0, (second?.offsetTop ?? 0) - firstBottom);
}

/**
 * Clamp the dragged row's vertical translation so it remains within the list bounds.
 * @param {number} rawDeltaY
 * @param {Array<HTMLElement>} reorderableItems
 * @param {number} fromIndex
 * @returns {number}
 */
export function clampDragDeltaY(rawDeltaY, reorderableItems, fromIndex) {
  if (
    !Array.isArray(reorderableItems) ||
    reorderableItems.length === 0 ||
    fromIndex < 0 ||
    fromIndex >= reorderableItems.length
  ) {
    return rawDeltaY;
  }
  const first = reorderableItems[0];
  const last = reorderableItems[reorderableItems.length - 1];
  const dragged = reorderableItems[fromIndex];
  const firstTop = first?.offsetTop ?? 0;
  const lastBottom = (last?.offsetTop ?? 0) + (last?.offsetHeight ?? 0);
  const draggedTop = dragged?.offsetTop ?? 0;
  const draggedHeight = dragged?.offsetHeight ?? 0;
  const minDelta = firstTop - draggedTop;
  const maxDelta = lastBottom - (draggedTop + draggedHeight);
  return Math.max(minDelta, Math.min(maxDelta, rawDeltaY));
}

/**
 * Compute the drop target index among non-default siblings using the dragged item's
 * visual vertical center against midpoints between consecutive candidate slot centers.
 * @param {number} dragCenterY
 * @param {Array<HTMLElement>} reorderableItems
 * @param {number} fromIndex
 * @param {number} gap
 * @returns {number}
 */
export function computeTargetIndex(dragCenterY, reorderableItems, fromIndex, gap) {
  if (!Array.isArray(reorderableItems) || reorderableItems.length < 2) {
    return 0;
  }
  const draggedHeight = reorderableItems[fromIndex]?.offsetHeight ?? 0;
  const firstTop = reorderableItems[0]?.offsetTop ?? 0;
  const otherItems = reorderableItems.filter((_, idx) => idx !== fromIndex);

  let slotTop = firstTop;
  let slotCenter = slotTop + draggedHeight / 2;

  for (let k = 0; k < otherItems.length; k += 1) {
    const nextSlotTop = slotTop + (otherItems[k]?.offsetHeight ?? 0) + gap;
    const nextSlotCenter = nextSlotTop + draggedHeight / 2;
    const midpoint = (slotCenter + nextSlotCenter) / 2;
    if (dragCenterY < midpoint) {
      return k;
    }
    slotTop = nextSlotTop;
    slotCenter = nextSlotCenter;
  }

  return otherItems.length;
}

/**
 * Shift non-dragging sibling rows out of the way to preview the open drop slot.
 * @param {{
 *   reorderableItems: Array<HTMLElement>,
 *   fromIndex: number,
 *   targetIndex: number,
 *   shiftDistance: number,
 * }} params
 */
export function applySiblingDisplacements({
  reorderableItems,
  fromIndex,
  targetIndex,
  shiftDistance,
}) {
  for (let i = 0; i < reorderableItems.length; i += 1) {
    if (i === fromIndex) {
      continue;
    }
    const el = reorderableItems[i];
    if (targetIndex < fromIndex && i >= targetIndex && i < fromIndex) {
      el.style?.setProperty?.("translate", `0px ${shiftDistance}px`);
    } else if (targetIndex > fromIndex && i > fromIndex && i <= targetIndex) {
      el.style?.setProperty?.("translate", `0px ${-shiftDistance}px`);
    } else {
      el.style?.removeProperty?.("translate");
    }
  }
}

/**
 * Remove inline `translate` displacements from reorderable rows.
 * @param {Array<HTMLElement>} reorderableItems
 * @param {HTMLElement | null} [excludeEl]
 */
export function clearSiblingDisplacements(reorderableItems, excludeEl = null) {
  for (const el of reorderableItems) {
    if (el !== excludeEl) {
      el?.style?.removeProperty?.("translate");
    }
  }
}

/**
 * Compute vertical auto-scroll velocity (px/sec) when the pointer enters top or bottom edge zones.
 * @param {HTMLElement | null | undefined} scrollEl
 * @param {number} lastClientY
 * @param {number} itemHeight
 * @param {number} maxSpeed
 * @returns {number}
 */
export function computeAutoScrollVelocity(scrollEl, lastClientY, itemHeight, maxSpeed) {
  if (!scrollEl || scrollEl.scrollHeight <= scrollEl.clientHeight) {
    return 0;
  }
  const scrollRect = scrollEl.getBoundingClientRect?.();
  if (!scrollRect || scrollRect.height <= 0) {
    return 0;
  }
  const edgeZone = Math.min(itemHeight || 42, scrollEl.clientHeight / 3);
  if (edgeZone <= 0) {
    return 0;
  }
  if (lastClientY < scrollRect.top + edgeZone) {
    const dist = Math.min(scrollRect.top + edgeZone - lastClientY, edgeZone * 2);
    return -(dist / edgeZone) * maxSpeed;
  }
  if (lastClientY > scrollRect.bottom - edgeZone) {
    const dist = Math.min(lastClientY - (scrollRect.bottom - edgeZone), edgeZone * 2);
    return (dist / edgeZone) * maxSpeed;
  }
  return 0;
}
