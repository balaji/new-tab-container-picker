import {
  COMMAND_OPEN_PICKER,
  eventToShortcut,
  formatShortcutForDisplay,
  getCommandShortcut,
  resetCommandShortcut,
  updateCommandShortcut,
} from "../lib/shortcuts.js";

/**
 * Manage keyboard shortcut recording, display formatting, reset, clear, and focus sync.
 * @param {{
 *   browserApi?: object,
 *   shortcutInput?: HTMLInputElement | null,
 *   resetShortcutBtn?: HTMLElement | null,
 *   clearShortcutBtn?: HTMLElement | null,
 *   win?: Window | null,
 *   isMac: boolean,
 *   showStatus: (text: string, isError?: boolean) => void,
 *   listeners: ReturnType<import("../lib/async.js").createListenerRegistry>,
 *   isDestroyed: () => boolean,
 * }} deps
 */
export function createShortcutController({
  browserApi,
  shortcutInput,
  resetShortcutBtn,
  clearShortcutBtn,
  win,
  isMac,
  showStatus,
  listeners,
  isDestroyed,
}) {
  const canCustomizeShortcut = typeof browserApi?.commands?.update === "function";
  const canResetShortcut = typeof browserApi?.commands?.reset === "function";

  let currentShortcut = "";
  let isRecording = false;

  function syncShortcutInput() {
    if (shortcutInput) {
      if (isRecording) {
        shortcutInput.value = "";
        shortcutInput.placeholder = "Press shortcut\u2026";
        if (shortcutInput.dataset) {
          shortcutInput.dataset.recording = "true";
        }
      } else {
        shortcutInput.value = formatShortcutForDisplay(currentShortcut, {
          isMac,
        });
        shortcutInput.placeholder = "";
        if (shortcutInput.dataset) {
          delete shortcutInput.dataset.recording;
        }
      }
      shortcutInput.disabled = !canCustomizeShortcut;
    }

    if (resetShortcutBtn) {
      resetShortcutBtn.disabled = !canResetShortcut;
    }
    if (clearShortcutBtn) {
      clearShortcutBtn.disabled = !canCustomizeShortcut || !currentShortcut;
    }
  }

  function startRecording() {
    if (!canCustomizeShortcut || isRecording) {
      return;
    }
    isRecording = true;
    syncShortcutInput();
  }

  function stopRecording() {
    if (!isRecording) {
      return;
    }
    isRecording = false;
    syncShortcutInput();
  }

  async function handleShortcutKeyDown(event) {
    if (!canCustomizeShortcut || event.key === "Tab") {
      return;
    }

    if (!isRecording) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault?.();
        startRecording();
      }
      return;
    }

    event.preventDefault?.();
    event.stopPropagation?.();

    const parsed = eventToShortcut(event, { isMac });
    if (parsed.status === "cancel") {
      isRecording = false;
      syncShortcutInput();
      shortcutInput?.blur?.();
      showStatus("", false);
      return;
    }

    if (parsed.status === "modifier-only") {
      return;
    }

    if (parsed.status === "invalid") {
      showStatus(parsed.error, true);
      return;
    }

    try {
      const saved = await updateCommandShortcut(
        browserApi?.commands,
        parsed.shortcut,
        COMMAND_OPEN_PICKER
      );
      if (isDestroyed()) {
        return;
      }
      currentShortcut = saved;
      isRecording = false;
      syncShortcutInput();
      shortcutInput?.blur?.();
      showStatus("Shortcut saved", false);
    } catch (error) {
      if (!isDestroyed()) {
        showStatus(
          error?.message ||
            "Firefox rejected that shortcut. Try another combination.",
          true
        );
      }
    }
  }

  async function handleResetShortcut() {
    if (!canResetShortcut) {
      return;
    }
    try {
      const resetValue = await resetCommandShortcut(
        browserApi?.commands,
        COMMAND_OPEN_PICKER
      );
      if (isDestroyed()) {
        return;
      }
      currentShortcut = resetValue;
      isRecording = false;
      syncShortcutInput();
      showStatus("Shortcut reset to default", false);
    } catch {
      if (!isDestroyed()) {
        showStatus("Could not reset shortcut", true);
      }
    }
  }

  async function handleClearShortcut() {
    if (!canCustomizeShortcut) {
      return;
    }
    try {
      await updateCommandShortcut(
        browserApi?.commands,
        "",
        COMMAND_OPEN_PICKER
      );
      if (isDestroyed()) {
        return;
      }
      currentShortcut = "";
      isRecording = false;
      syncShortcutInput();
      showStatus("Shortcut cleared", false);
    } catch {
      if (!isDestroyed()) {
        showStatus("Could not clear shortcut", true);
      }
    }
  }

  async function handleWindowFocus() {
    if (
      isDestroyed() ||
      isRecording ||
      typeof browserApi?.commands?.getAll !== "function"
    ) {
      return;
    }
    const latest = await getCommandShortcut(
      browserApi.commands,
      COMMAND_OPEN_PICKER
    );
    if (!isDestroyed() && !isRecording && latest !== currentShortcut) {
      currentShortcut = latest;
      syncShortcutInput();
    }
  }

  function attachListeners() {
    listeners.addDom(shortcutInput, "focus", startRecording);
    listeners.addDom(shortcutInput, "click", startRecording);
    listeners.addDom(shortcutInput, "blur", stopRecording);
    listeners.addDom(shortcutInput, "keydown", handleShortcutKeyDown);
    listeners.addDom(resetShortcutBtn, "click", handleResetShortcut);
    listeners.addDom(clearShortcutBtn, "click", handleClearShortcut);
    listeners.addDom(win, "focus", handleWindowFocus);
  }

  return {
    setShortcut(nextShortcut) {
      currentShortcut = nextShortcut;
      syncShortcutInput();
    },
    getShortcut: () => currentShortcut,
    attachListeners,
  };
}
