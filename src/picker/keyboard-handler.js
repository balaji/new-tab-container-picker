/**
 * Create a keydown handler for listbox navigation, confirmation, escape cancel, and focus management.
 * @param {{
 *   doc: Document,
 *   searchInput: HTMLInputElement,
 *   settingsBtn?: HTMLElement | null,
 *   toggleBtn?: HTMLElement | null,
 *   regroupBtn?: HTMLElement | null,
 *   manageBtn?: HTMLElement | null,
 *   isSuspended?: () => boolean,
 *   onEscapeSuspended?: () => boolean,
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
  manageBtn,
  isSuspended,
  onEscapeSuspended,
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
    if (isSuspended?.()) {
      if (event.key === "Escape" && !event.isComposing && onEscapeSuspended?.()) {
        event.preventDefault();
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      if (onCancelDrag?.()) {
        return;
      }
      onCancel?.();
      return;
    }

    // Header and footer buttons handle Enter/Space natively.
    const isActionFocused = [settingsBtn, toggleBtn, regroupBtn, manageBtn].some(
      (el) => Boolean(el) && doc.activeElement === el
    );
    if (isActionFocused && (event.key === "Enter" || event.key === " ")) {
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
      if (isActionFocused) {
        focusSearchInput();
      }
      onMove?.(1);
      return;
    }

    if (event.key === "ArrowUp" || (event.ctrlKey && event.key.toLowerCase() === "p")) {
      event.preventDefault();
      if (isActionFocused) {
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
