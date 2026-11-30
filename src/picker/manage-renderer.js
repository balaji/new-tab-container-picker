import { createContainerIconElement } from "./list-renderer.js";

const SVG_NS = "http://www.w3.org/2000/svg";

export const EDIT_ICON_PATHS = [
  "M11.3 2.7L13.3 4.7L5.5 12.5H3.5V10.5L11.3 2.7Z",
  "M9.7 4.3L11.7 6.3",
];

export const DELETE_ICON_PATHS = [
  "M3 4.5H13",
  "M6 4.5V3H10V4.5",
  "M4.5 4.5L5.2 13H10.8L11.5 4.5",
];

/**
 * Create a small icon-only action button for a container management row.
 * @param {Document} doc
 * @param {{ label: string, className: string, iconPaths: string[], onClick: () => void }} options
 */
export function createRowActionButton(doc, { label, className, iconPaths, onClick }) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "manage-row-icon");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  for (const d of iconPaths) {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.3");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
  }
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.setAttribute("aria-label", label);
  btn.setAttribute("title", label);
  btn.append(svg);
  btn.addEventListener("click", onClick);
  return btn;
}

/**
 * Update a container list in-place as a fallback when reloadContainers returns null.
 * @param {Array<object>} prev
 * @param {string | null} targetId
 * @param {object | undefined} container
 */
export function applyFallbackContainerChange(prev, targetId, container) {
  if (!container) return prev;
  if (targetId) {
    return prev.map((c) => (c.cookieStoreId === targetId ? container : c));
  }
  const defaultIdx = prev.findIndex((c) => c.isDefault);
  return defaultIdx < 0
    ? [...prev, container]
    : [...prev.slice(0, defaultIdx), container, ...prev.slice(defaultIdx)];
}

/**
 * Render an accessible radio group of visually hidden inputs and decorated labels.
 * @param {Document} doc
 * @param {object} options
 * @returns {Array<HTMLInputElement>}
 */
export function renderRadioGroup(
  doc,
  { groupEl, name, idPrefix, entries, valueKey, selectedValue, labelClass, decorate }
) {
  if (!groupEl) return [];
  const inputs = [];
  const nodes = [];
  for (const entry of entries) {
    const val = entry[valueKey];
    const input = doc.createElement("input");
    input.type = "radio";
    input.className = "visually-hidden";
    input.name = name;
    input.id = `${idPrefix}-${val}`;
    input.value = val;
    input.checked = val === selectedValue;

    const label = doc.createElement("label");
    label.className = labelClass;
    label.setAttribute("for", input.id);
    label.setAttribute("title", entry.label);

    const sr = doc.createElement("span");
    sr.className = "visually-hidden";
    sr.textContent = entry.label;
    label.append(decorate(label, entry), sr);

    inputs.push(input);
    nodes.push(input, label);
  }
  groupEl.replaceChildren(...nodes);
  return inputs;
}

/**
 * Create a keyboard-accessible drag handle button for a Manage Containers row.
 * @param {Document} doc
 * @param {string} containerName
 * @param {(event: PointerEvent, handleEl: HTMLButtonElement) => void} onPointerDown
 * @returns {HTMLButtonElement}
 */
export function createDragHandleElement(doc, containerName, onPointerDown) {
  const handleEl = doc.createElement("button");
  handleEl.type = "button";
  handleEl.className = "manage-drag-handle";
  handleEl.setAttribute(
    "aria-label",
    containerName ? `Reorder ${containerName}` : "Reorder container"
  );
  handleEl.setAttribute(
    "aria-description",
    "Drag to reorder, or use Up and Down arrow keys"
  );
  handleEl.setAttribute("title", "Drag to reorder (or Up / Down arrow)");

  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "manage-drag-handle-icon");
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
  handleEl.addEventListener("pointerdown", (event) => {
    onPointerDown?.(event, handleEl);
  });
  return handleEl;
}

function createShortcutBadgeElement(doc, shortcutChar, isCustom = false) {
  if (typeof shortcutChar !== "string" || shortcutChar.length === 0) {
    return null;
  }
  const lower = shortcutChar.toLowerCase();
  const kbd = doc.createElement("kbd");
  kbd.className = "container-shortcut-key";
  kbd.setAttribute("aria-hidden", "true");
  kbd.setAttribute(
    "title",
    isCustom ? `Custom shortcut: ${lower}` : `Auto shortcut: ${lower}`
  );
  kbd.textContent = lower;
  return kbd;
}

/**
 * Render the list of custom containers inside the Manage Containers view.
 * @param {Document} doc
 * @param {{
 *   listEl: HTMLElement | null,
 *   emptyEl: HTMLElement | null,
 *   containers: Array<object>,
 *   reorderable: boolean,
 *   shortcutChars?: Map<string, string> | null,
 *   customShortcutChars?: Map<string, string> | null,
 *   onEdit: (container: object, triggerEl: HTMLElement) => void,
 *   onDelete: (container: object, triggerEl: HTMLElement) => void,
 *   onHandlePointerDown?: (event: PointerEvent, itemEl: HTMLElement, handleEl: HTMLElement) => void,
 * }} options
 */
export function renderManageContainerList(
  doc,
  {
    listEl,
    emptyEl,
    containers,
    reorderable,
    shortcutChars = null,
    customShortcutChars = null,
    onEdit,
    onDelete,
    onHandlePointerDown,
  }
) {
  if (!listEl) return;
  const customContainers = containers.filter((c) => !c.isDefault);
  const fragment = doc.createDocumentFragment();

  for (const container of customContainers) {
    const li = doc.createElement("li");
    li.className = "manage-item";
    li.dataset.cookieStoreId = container.cookieStoreId;
    li.dataset.containerName = String(container.name ?? "");
    if (container.colorCode) {
      li.style?.setProperty?.("--container-color", container.colorCode);
    }

    if (reorderable) {
      const handleEl = createDragHandleElement(
        doc,
        String(container.name ?? ""),
        (event, btn) => onHandlePointerDown?.(event, li, btn)
      );
      li.append(handleEl);
    }

    const nameEl = doc.createElement("span");
    nameEl.className = "manage-item-name";
    nameEl.textContent = String(container.name ?? "");

    const actionsEl = doc.createElement("div");
    actionsEl.className = "manage-item-actions";
    const editBtn = createRowActionButton(doc, {
      label: `Edit ${container.name}`,
      className: "manage-row-button",
      iconPaths: EDIT_ICON_PATHS,
      onClick: () => onEdit(container, editBtn),
    });
    const deleteBtn = createRowActionButton(doc, {
      label: `Delete ${container.name}`,
      className: "manage-row-button manage-row-button--danger",
      iconPaths: DELETE_ICON_PATHS,
      onClick: () => onDelete(container, deleteBtn),
    });

    actionsEl.append(editBtn, deleteBtn);
    const shortcutBadge = createShortcutBadgeElement(
      doc,
      shortcutChars?.get(container.cookieStoreId),
      Boolean(customShortcutChars?.has(container.cookieStoreId))
    );
    li.append(createContainerIconElement(doc, container), nameEl);
    if (shortcutBadge) {
      li.append(shortcutBadge);
    }
    li.append(actionsEl);
    fragment.append(li);
  }

  listEl.replaceChildren(fragment);
  const isEmpty = customContainers.length === 0;
  listEl.hidden = isEmpty;
  if (emptyEl) emptyEl.hidden = !isEmpty;
}

/**
 * Render the pinned, non-reorderable, non-deletable Default container row
 * inside Manage Containers so users can customize its shortcut key.
 * @param {Document} doc
 * @param {{
 *   containerEl: HTMLElement | null,
 *   defaultContainer: object | null | undefined,
 *   shortcutChars?: Map<string, string> | null,
 *   customShortcutChars?: Map<string, string> | null,
 *   onEdit: (container: object, triggerEl: HTMLElement) => void,
 * }} options
 */
export function renderManageDefaultRow(
  doc,
  {
    containerEl,
    defaultContainer,
    shortcutChars = null,
    customShortcutChars = null,
    onEdit,
  }
) {
  if (!containerEl) return;
  if (!defaultContainer) {
    containerEl.replaceChildren();
    containerEl.hidden = true;
    return;
  }

  const row = doc.createElement("div");
  row.className = "manage-item manage-item--default";
  row.dataset.cookieStoreId = defaultContainer.cookieStoreId;
  row.dataset.containerName = String(defaultContainer.name ?? "Default");

  const nameEl = doc.createElement("span");
  nameEl.className = "manage-item-name";
  nameEl.textContent = String(defaultContainer.name ?? "Default");

  const shortcutBadge = createShortcutBadgeElement(
    doc,
    shortcutChars?.get(defaultContainer.cookieStoreId),
    Boolean(customShortcutChars?.has(defaultContainer.cookieStoreId))
  );

  const actionsEl = doc.createElement("div");
  actionsEl.className = "manage-item-actions";
  const editBtn = createRowActionButton(doc, {
    label: "Edit Default shortcut",
    className: "manage-row-button",
    iconPaths: EDIT_ICON_PATHS,
    onClick: () => onEdit(defaultContainer, editBtn),
  });
  actionsEl.append(editBtn);

  row.append(createContainerIconElement(doc, defaultContainer), nameEl);
  if (shortcutBadge) {
    row.append(shortcutBadge);
  }
  row.append(actionsEl);

  containerEl.replaceChildren(row);
  containerEl.hidden = false;
}

/**
 * Find the drag-handle button for a given container ID inside the Manage list.
 * @param {HTMLElement | null} listEl
 * @param {string} cookieStoreId
 * @returns {HTMLElement | null}
 */
export function findManageDragHandle(listEl, cookieStoreId) {
  if (!listEl || !cookieStoreId) return null;
  const rows = Array.from(listEl.querySelectorAll(".manage-item"));
  const targetRow = rows.find((el) => el.dataset?.cookieStoreId === cookieStoreId);
  if (!targetRow) return null;
  return (
    Array.from(targetRow.children ?? []).find((el) =>
      el.classList?.contains("manage-drag-handle")
    ) ?? null
  );
}

/**
 * Render a container badge preview inside the Manage add/edit or delete view.
 * @param {Document} doc
 * @param {HTMLElement | null} targetEl
 * @param {{ name?: string, color?: string, colorCode?: string | null, icon?: string, iconUrl?: string | null, isDefault?: boolean, shortcutChar?: string | null, isCustomShortcut?: boolean }} container
 * @param {{ colors: ReadonlyArray<object>, icons: ReadonlyArray<object> }} options
 */
export function renderManagePreviewBadge(doc, targetEl, container, { colors, icons }) {
  if (!targetEl) return;
  const isDefault = Boolean(container.isDefault);
  targetEl.classList?.toggle("manage-preview--default", isDefault);
  if (isDefault) {
    targetEl.style?.removeProperty?.("--container-color");
  } else {
    const colorCode =
      container.colorCode ??
      colors.find((c) => c.color === container.color)?.colorCode ??
      "#37adff";
    targetEl.style?.setProperty?.("--container-color", colorCode);
  }

  const iconUrl = isDefault
    ? null
    : (container.iconUrl ??
      icons.find((i) => i.icon === container.icon)?.iconUrl ??
      null);
  const iconEl = createContainerIconElement(doc, { isDefault, iconUrl });
  const nameEl = doc.createElement("span");
  nameEl.className = "manage-preview-name";
  nameEl.textContent = container.name || "Container name";

  const shortcutBadge = createShortcutBadgeElement(
    doc,
    container.shortcutChar,
    Boolean(container.isCustomShortcut)
  );
  if (shortcutBadge) {
    targetEl.replaceChildren(iconEl, nameEl, shortcutBadge);
  } else {
    targetEl.replaceChildren(iconEl, nameEl);
  }
}
