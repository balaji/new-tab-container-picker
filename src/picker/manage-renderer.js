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
