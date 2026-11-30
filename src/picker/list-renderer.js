import {
  DEFAULT_COOKIE_STORE_ID,
  SAFE_CONTAINER_ICON_URL_RE,
} from "../lib/containers.js";

export const SAFE_ICON_URL_RE = SAFE_CONTAINER_ICON_URL_RE;

const SVG_NS = "http://www.w3.org/2000/svg";

function createDefaultIconElement(doc) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "container-icon container-icon--default");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");

  const rect = doc.createElementNS(SVG_NS, "rect");
  rect.setAttribute("x", "2.25");
  rect.setAttribute("y", "3");
  rect.setAttribute("width", "11.5");
  rect.setAttribute("height", "10");
  rect.setAttribute("rx", "2");
  rect.setAttribute("stroke", "currentColor");
  rect.setAttribute("stroke-width", "1.4");

  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M2.5 6.25H13.5");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.3");

  svg.append(rect, path);
  return svg;
}

function createDragHandleElement(doc) {
  const handleEl = doc.createElement("span");
  handleEl.className = "container-drag-handle";
  handleEl.setAttribute("aria-hidden", "true");
  handleEl.setAttribute("title", "Drag to reorder (or Alt+Up / Alt+Down)");

  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "container-drag-handle-icon");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");

  const dotPositions = [
    [5.5, 4],
    [10.5, 4],
    [5.5, 8],
    [10.5, 8],
    [5.5, 12],
    [10.5, 12],
  ];
  for (const [cx, cy] of dotPositions) {
    const circle = doc.createElementNS(SVG_NS, "circle");
    circle.setAttribute("cx", String(cx));
    circle.setAttribute("cy", String(cy));
    circle.setAttribute("r", "1.25");
    svg.append(circle);
  }

  handleEl.append(svg);
  return handleEl;
}

/**
 * Create the visual icon element for a Default or named Firefox container row.
 * @param {Document} doc
 * @param {{ isDefault?: boolean, iconUrl?: string | null }} container
 * @returns {Element}
 */
export function createContainerIconElement(doc, container) {
  if (container.isDefault) {
    return createDefaultIconElement(doc);
  }

  const iconEl = doc.createElement("span");
  iconEl.setAttribute("aria-hidden", "true");

  if (
    typeof container.iconUrl === "string" &&
    SAFE_ICON_URL_RE.test(container.iconUrl)
  ) {
    iconEl.className = "container-icon container-icon--masked";
    iconEl.style.setProperty("--container-icon-url", `url("${container.iconUrl}")`);
  } else {
    iconEl.className = "container-icon container-icon--dot";
  }

  return iconEl;
}

/**
 * Render container list items, empty state visibility, and active ARIA highlight state.
 * @param {{
 *   doc: Document,
 *   listEl: HTMLElement,
 *   emptyStateEl: HTMLElement,
 *   searchInput: HTMLElement,
 *   onHoverIndex?: (index: number) => void,
 *   onSelectContainer?: (cookieStoreId: string) => void,
 *   onHandlePointerDown?: (event: PointerEvent, itemEl: HTMLElement, handleEl: HTMLElement) => void,
 *   isPointerDragging?: () => boolean,
 *   shouldSuppressClick?: () => boolean,
 * }} deps
 */
export function createListRenderer({
  doc,
  listEl,
  emptyStateEl,
  searchInput,
  onHoverIndex,
  onSelectContainer,
  onHandlePointerDown,
  isPointerDragging,
  shouldSuppressClick,
}) {
  /**
   * Sync aria-selected across rendered options and aria-activedescendant on the search input.
   * @param {number} activeIndex
   * @param {{ scroll?: boolean }} [options]
   */
  function updateActiveHighlight(activeIndex, { scroll = true } = {}) {
    const items = listEl.querySelectorAll(".container-item");
    let activeId = "";

    items.forEach((el, idx) => {
      const isSelected = idx === activeIndex;
      el.setAttribute("aria-selected", isSelected ? "true" : "false");
      if (isSelected) {
        activeId = el.id;
        if (scroll && typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ block: "nearest" });
        }
      }
    });

    if (activeId) {
      searchInput.setAttribute("aria-activedescendant", activeId);
    } else {
      searchInput.removeAttribute("aria-activedescendant");
    }
  }

  /**
   * Re-index rendered option IDs after an in-place DOM move and refresh active ARIA highlight.
   * @param {number} activeIndex
   * @param {{ scroll?: boolean }} [options]
   */
  function syncItemIndices(activeIndex, { scroll = false } = {}) {
    const items = listEl.querySelectorAll(".container-item");
    items.forEach((el, idx) => {
      el.id = `container-option-${idx}`;
    });
    updateActiveHighlight(activeIndex, { scroll });
  }

  /**
   * Render the filtered list of containers and toggle empty state visibility.
   * @param {Array<object>} containers
   * @param {number} activeIndex
   * @param {{ shortcutChars?: Map<string, string> | null, reorderable?: boolean }} [options]
   */
  function render(
    containers,
    activeIndex,
    { shortcutChars = null, reorderable = false } = {}
  ) {
    const fragment = doc.createDocumentFragment();

    if (reorderable) {
      listEl.setAttribute(
        "aria-description",
        "Use Alt plus Up or Down arrow to reorder containers"
      );
    } else {
      listEl.removeAttribute("aria-description");
    }

    containers.forEach((container, index) => {
      const li = doc.createElement("li");
      li.id = `container-option-${index}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", index === activeIndex ? "true" : "false");
      li.dataset.cookieStoreId = container.cookieStoreId;
      li.dataset.containerName = String(container.name ?? "");

      if (container.isDefault) {
        li.className = "container-item container-item--default";
      } else {
        li.className = "container-item container-item--colored";
        if (container.colorCode) {
          li.style.setProperty("--container-color", container.colorCode);
        }
      }

      const iconEl = createContainerIconElement(doc, container);
      const nameEl = doc.createElement("span");
      nameEl.className = "container-name";
      nameEl.textContent = String(container.name ?? "");

      li.append(iconEl, nameEl);

      const shortcutChar = shortcutChars?.get(container.cookieStoreId);
      if (typeof shortcutChar === "string" && shortcutChar.length > 0) {
        const shortcutEl = doc.createElement("kbd");
        shortcutEl.className = "container-shortcut-key";
        shortcutEl.setAttribute("aria-hidden", "true");
        shortcutEl.textContent = shortcutChar.toLowerCase();
        li.append(shortcutEl);
      }

      if (container.isDefault) {
        const badgeEl = doc.createElement("span");
        badgeEl.className = "container-badge";
        badgeEl.textContent = DEFAULT_COOKIE_STORE_ID;
        li.append(badgeEl);
      } else if (reorderable) {
        const dragHandleEl = createDragHandleElement(doc);
        dragHandleEl.addEventListener("pointerdown", (event) => {
          onHandlePointerDown?.(event, li, dragHandleEl);
        });
        dragHandleEl.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
        });
        li.append(dragHandleEl);
      }

      li.addEventListener("mouseenter", () => {
        if (isPointerDragging?.()) {
          return;
        }
        const items = listEl.querySelectorAll(".container-item");
        const currentIndex = Array.prototype.indexOf.call(items, li);
        if (currentIndex >= 0) {
          onHoverIndex?.(currentIndex);
        }
      });

      li.addEventListener("click", (event) => {
        event.preventDefault();
        if (
          shouldSuppressClick?.() ||
          event.target?.closest?.(".container-drag-handle")
        ) {
          return;
        }
        onSelectContainer?.(container.cookieStoreId);
      });

      fragment.append(li);
    });

    listEl.replaceChildren(fragment);

    const isEmpty = containers.length === 0;
    listEl.hidden = isEmpty;
    emptyStateEl.hidden = !isEmpty;

    updateActiveHighlight(activeIndex, { scroll: false });
  }

  return {
    render,
    updateActiveHighlight,
    syncItemIndices,
  };
}
