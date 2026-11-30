const EDGE_MARKER_OFFSET_PX = 2.5;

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
 * Clear drop-marker attributes and custom properties from the list container.
 * @param {HTMLElement | null | undefined} listEl
 */
export function clearDropMarker(listEl) {
  if (!listEl) {
    return;
  }
  listEl.removeAttribute?.("data-drop");
  listEl.style?.removeProperty?.("--drop-x");
  listEl.style?.removeProperty?.("--drop-y");
  listEl.style?.removeProperty?.("--drop-w");
}

/**
 * Compute the drop target index among non-default siblings using layout midpoints.
 * @param {HTMLElement} listEl
 * @param {number} clientY
 * @param {Array<HTMLElement>} reorderableItems
 * @param {number} fromIndex
 * @returns {number}
 */
export function computeTargetIndex(listEl, clientY, reorderableItems, fromIndex) {
  const listRect = listEl.getBoundingClientRect?.() ?? { top: 0 };
  const pointerY =
    clientY - listRect.top - (listEl.clientTop || 0) + (listEl.scrollTop || 0);
  const otherItems = reorderableItems.filter((_, idx) => idx !== fromIndex);

  for (let k = 0; k < otherItems.length; k += 1) {
    const sibling = otherItems[k];
    const midpoint = (sibling.offsetTop ?? 0) + (sibling.offsetHeight ?? 0) / 2;
    if (pointerY < midpoint) {
      return k;
    }
  }

  return otherItems.length;
}

/**
 * Position or hide the fixed drop marker line + ring in the gap for targetIndex.
 * @param {{
 *   listEl: HTMLElement | null | undefined,
 *   scrollEl: HTMLElement | null | undefined,
 *   otherItems: Array<HTMLElement>,
 *   defaultItem: HTMLElement | null,
 *   fromIndex: number,
 *   targetIndex: number,
 * }} params
 */
export function updateDropMarker({
  listEl,
  scrollEl,
  otherItems,
  defaultItem,
  fromIndex,
  targetIndex,
}) {
  if (!listEl) {
    return;
  }
  if (targetIndex === fromIndex) {
    clearDropMarker(listEl);
    return;
  }

  const prevItem = targetIndex > 0 ? otherItems[targetIndex - 1] : null;
  const nextItem = targetIndex < otherItems.length ? otherItems[targetIndex] : null;
  const prevRect = prevItem?.getBoundingClientRect?.() ?? null;
  const nextRect = nextItem?.getBoundingClientRect?.() ?? null;

  let y = null;
  if (prevRect && nextRect) {
    y = (prevRect.bottom + nextRect.top) / 2;
  } else if (nextRect) {
    y = nextRect.top - EDGE_MARKER_OFFSET_PX;
  } else if (prevRect) {
    const defaultRect = defaultItem?.getBoundingClientRect?.() ?? null;
    y = defaultRect
      ? (prevRect.bottom + defaultRect.top) / 2
      : prevRect.bottom + EDGE_MARKER_OFFSET_PX;
  }

  const refRect = nextRect ?? prevRect;
  if (!refRect || typeof y !== "number") {
    clearDropMarker(listEl);
    return;
  }

  const scrollRect = scrollEl?.getBoundingClientRect?.() ?? null;
  if (
    scrollRect &&
    scrollRect.height > 0 &&
    (y < scrollRect.top || y > scrollRect.bottom)
  ) {
    clearDropMarker(listEl);
    return;
  }

  listEl.setAttribute?.("data-drop", "vertical");
  listEl.style?.setProperty?.("--drop-x", `${refRect.left}px`);
  listEl.style?.setProperty?.("--drop-y", `${y}px`);
  listEl.style?.setProperty?.("--drop-w", `${refRect.width}px`);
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
