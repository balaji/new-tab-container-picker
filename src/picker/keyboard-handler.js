/**
 * Create a keydown handler for listbox navigation, confirmation, escape cancel, and focus management.
 * @param {{
 *   doc: Document,
 *   searchInput: HTMLInputElement,
 *   settingsBtn?: HTMLElement | null,
 *   toggleBtn?: HTMLElement | null,
 *   regroupBtn?: HTMLElement | null,
 *   focusSearchInput: () => void,
 *   getItemCount: () => number,
 *   onMove?: (delta: number) => void,
 *   onReorder?: (delta: -1 | 1) => boolean,
 *   onJump?: (edge: "start" | "end") => void,
 *   onConfirm?: () => void,
 *   onCancelDrag?: () => boolean,
 *   onCancel?: () => void,
 * }} deps
 * @returns {(event: KeyboardEvent) => void}
 */
export function createKeyboardHandler({
  doc,
  searchInput,
  settingsBtn,
  toggleBtn,
  regroupBtn,
  focusSearchInput,
  getItemCount,
  onMove,
  onReorder,
  onJump,
  onConfirm,
  onCancelDrag,
  onCancel,
}) {
  return function handleKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (onCancelDrag?.()) {
        return;
      }
      onCancel?.();
      return;
    }

    // Footer buttons (settings, on/off switch, regroup) handle Enter/Space natively.
    const isSettingsFocused = [settingsBtn, toggleBtn, regroupBtn].some(
      (el) => Boolean(el) && doc.activeElement === el
    );
    if (isSettingsFocused && (event.key === "Enter" || event.key === " ")) {
      return;
    }

    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      (event.key === "ArrowDown" || event.key === "ArrowUp")
    ) {
      if (onReorder?.(event.key === "ArrowDown" ? 1 : -1)) {
        event.preventDefault();
      }
      return;
    }

    if (
      event.key === "ArrowDown" ||
      (event.ctrlKey && event.key.toLowerCase() === "n")
    ) {
      event.preventDefault();
      if (isSettingsFocused) {
        focusSearchInput();
      }
      onMove?.(1);
      return;
    }

    if (event.key === "ArrowUp" || (event.ctrlKey && event.key.toLowerCase() === "p")) {
      event.preventDefault();
      if (isSettingsFocused) {
        focusSearchInput();
      }
      onMove?.(-1);
      return;
    }

    if (
      (event.key === "Home" || event.key === "End") &&
      getItemCount() > 0 &&
      (doc.activeElement !== searchInput || searchInput.value === "")
    ) {
      event.preventDefault();
      onJump?.(event.key === "Home" ? "start" : "end");
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      onConfirm?.();
      return;
    }

    if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      doc.activeElement !== searchInput
    ) {
      focusSearchInput();
    }
  };
}
