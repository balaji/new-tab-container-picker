import { createListenerRegistry } from "../lib/async.js";
import {
  computeUniqueShortcutChars,
  filterContainers,
  getNextIndex,
} from "../lib/filter.js";
import {
  applySettingsChanges,
  DEFAULT_SETTINGS,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_EXTENSION_ENABLED,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  saveSettings,
} from "../lib/settings.js";
import { createStatusAnnouncer } from "./announcer.js";
import { createDragReorderController } from "./drag-reorder.js";
import { createKeyboardHandler } from "./keyboard-handler.js";
import { createListRenderer } from "./list-renderer.js";
import { createPickerClient } from "./picker-client.js";
import { createReorderCoordinator } from "./reorder-coordinator.js";

const FOCUS_FALLBACK_DELAY_MS = 50;
const DEFAULT_EMPTY_STATE_TEXT = "No matching containers";

export const UNAVAILABLE_MESSAGES = Object.freeze({
  "private-window": "Container tabs aren\u2019t available in Private Windows.",
  "containers-disabled":
    "Container Tabs are disabled or no containers exist. Enable Container Tabs in Firefox Settings (General \u2192 Tabs).",
});

/**
 * Initialize and control the container picker toolbar popup UI.
 * @param {{ browserApi?: object, doc?: Document, win?: Window }} [deps]
 */
export async function createPickerController(deps = {}) {
  const doc = deps.doc ?? document;
  const win = deps.win ?? window;
  const browserApi = deps.browserApi ?? globalThis.browser;

  const searchInput = doc.getElementById("container-search");
  const listEl = doc.getElementById("container-list");
  const emptyStateEl = doc.getElementById("empty-state");
  const announcerEl = doc.getElementById("status-announcer");
  const settingsBtn = doc.getElementById("open-settings");
  const toggleBtn = doc.getElementById("extension-toggle");
  const regroupBtn = doc.getElementById("regroup-tabs");
  const targetUrlBanner = doc.getElementById("target-url-banner");
  const targetUrlText = doc.getElementById("target-url-text");
  const errorEl = doc.getElementById("picker-error");

  let allContainers = [];
  let filteredContainers = [];
  let shortcutChars = new Map();
  let activeIndex = 0;
  let autoOpenSingleMatch = false;
  let groupTabsByContainer = false;
  let unavailableReason = null;
  let isComposing = false;
  let focusTimerId = null;
  let destroyed = false;
  let extensionEnabled = true;

  const announcer = createStatusAnnouncer(announcerEl);

  function getActiveShortcutChars(hasQuery) {
    return autoOpenSingleMatch && !hasQuery ? shortcutChars : null;
  }

  function focusSearchInput() {
    if (
      !destroyed &&
      !unavailableReason &&
      !client.isSettled() &&
      searchInput &&
      !searchInput.disabled &&
      typeof searchInput.focus === "function"
    ) {
      searchInput.focus();
    }
  }

  function setErrorMessage(message) {
    if (!errorEl) {
      return;
    }
    errorEl.textContent = message ?? "";
    errorEl.hidden = !message;
  }

  function renderRegroupButton() {
    if (!regroupBtn) {
      return;
    }
    regroupBtn.hidden = !(
      groupTabsByContainer &&
      extensionEnabled &&
      !unavailableReason
    );
  }

  function renderExtensionToggle() {
    if (!toggleBtn) {
      return;
    }
    toggleBtn.setAttribute?.("aria-checked", String(extensionEnabled));
    toggleBtn.setAttribute?.(
      "title",
      extensionEnabled
        ? "Pause advanced features (new tabs, external links & container groups)"
        : "Resume advanced features (new tabs, external links & container groups)"
    );
  }

  async function handleToggleClick() {
    extensionEnabled = !extensionEnabled;
    renderExtensionToggle();
    renderRegroupButton();
    announcer.announceImmediate(
      extensionEnabled ? "Advanced features turned on" : "Advanced features turned off"
    );
    try {
      await saveSettings(browserApi?.storage?.local, {
        [STORAGE_KEY_EXTENSION_ENABLED]: extensionEnabled,
      });
    } catch {
      extensionEnabled = !extensionEnabled;
      renderExtensionToggle();
      renderRegroupButton();
      setErrorMessage("Couldn\u2019t save the advanced features setting. Try again.");
    }
  }

  function handleStorageChanged(changes, areaName) {
    if (areaName !== "local" || !changes) {
      return;
    }
    const { next, changedKeys } = applySettingsChanges(
      {
        [STORAGE_KEY_EXTENSION_ENABLED]: extensionEnabled,
        [STORAGE_KEY_GROUP_BY_CONTAINER]: groupTabsByContainer,
        [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: autoOpenSingleMatch,
      },
      changes
    );
    if (changedKeys.has(STORAGE_KEY_EXTENSION_ENABLED)) {
      extensionEnabled = Boolean(next[STORAGE_KEY_EXTENSION_ENABLED]);
      renderExtensionToggle();
      renderRegroupButton();
    }
    if (changedKeys.has(STORAGE_KEY_GROUP_BY_CONTAINER)) {
      groupTabsByContainer = Boolean(next[STORAGE_KEY_GROUP_BY_CONTAINER]);
      renderRegroupButton();
    }
    if (changedKeys.has(STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH)) {
      autoOpenSingleMatch = Boolean(next[STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]);
      if (!unavailableReason && !client.isSettled() && allContainers.length > 0) {
        const hasQuery = searchInput.value.trim().length > 0;
        listRenderer.render(filteredContainers, activeIndex, {
          shortcutChars: getActiveShortcutChars(hasQuery),
          reorderable: reorderCoordinator.canReorder(hasQuery),
        });
      }
    }
  }

  const client = createPickerClient({
    browserApi,
    win,
    announcer,
    onPreviewReset: () => {
      searchInput.value = "";
      applyFilter();
    },
    onError: (message) => {
      setErrorMessage(message);
      focusSearchInput();
    },
  });

  if (client.isInTabMode) {
    doc.documentElement?.setAttribute?.("data-mode", "tab");
  }

  if (client.targetUrl) {
    if (targetUrlBanner) {
      targetUrlBanner.hidden = false;
      targetUrlBanner.setAttribute?.("title", client.targetUrl);
    }
    if (targetUrlText) {
      targetUrlText.textContent = client.targetUrl;
    }
    try {
      const { host } = new URL(client.targetUrl);
      if (host) {
        doc.title = `Open ${host} in Container`;
      }
    } catch {
      // Keep default document title
    }
  }

  function pickContainer(cookieStoreId) {
    setErrorMessage("");
    const chosen = allContainers.find((c) => c.cookieStoreId === cookieStoreId);
    return client.pickContainer(cookieStoreId, chosen?.name);
  }

  function renderCurrentList(preferredCookieStoreId = null) {
    const query = searchInput?.value ?? "";
    const hasQuery = query.trim().length > 0;
    filteredContainers = hasQuery
      ? filterContainers(allContainers, query)
      : allContainers.slice();
    if (filteredContainers.length === 0) {
      activeIndex = -1;
    } else if (preferredCookieStoreId) {
      const idx = filteredContainers.findIndex(
        (c) => c.cookieStoreId === preferredCookieStoreId
      );
      activeIndex =
        idx >= 0
          ? idx
          : Math.min(Math.max(activeIndex, 0), filteredContainers.length - 1);
    } else {
      activeIndex = Math.min(Math.max(activeIndex, 0), filteredContainers.length - 1);
    }
    listRenderer.render(filteredContainers, activeIndex, {
      shortcutChars: getActiveShortcutChars(hasQuery),
      reorderable: reorderCoordinator.canReorder(hasQuery),
    });
  }

  const dragReorder = createDragReorderController({
    doc,
    win,
    listEl,
    scrollEl: listEl?.parentElement ?? null,
    onCommitReorder: (fromIndex, targetIndex) =>
      reorderCoordinator.commitReorder(fromIndex, targetIndex),
    onCancelDrag: (containerName) => {
      announcer.announceImmediate(
        containerName ? `Reordering ${containerName} canceled` : "Reordering canceled"
      );
    },
  });

  const listRenderer = createListRenderer({
    doc,
    listEl,
    emptyStateEl,
    searchInput,
    onHoverIndex(index) {
      if (activeIndex !== index) {
        activeIndex = index;
        listRenderer.updateActiveHighlight(activeIndex, { scroll: false });
      }
    },
    onSelectContainer: pickContainer,
    onHandlePointerDown: dragReorder.handlePointerDown,
    isPointerDragging: dragReorder.isDragging,
    shouldSuppressClick: dragReorder.shouldSuppressClick,
  });

  const reorderCoordinator = createReorderCoordinator({
    client,
    announcer,
    getState: () => ({
      allContainers,
      filteredContainers,
      activeIndex,
      unavailableReason,
      destroyed,
      hasQuery: (searchInput?.value ?? "").trim().length > 0,
    }),
    applyReorderedState: (nextContainers, nextActiveIndex) => {
      allContainers = nextContainers;
      shortcutChars = computeUniqueShortcutChars(allContainers);
      filteredContainers = nextContainers.slice();
      activeIndex = nextActiveIndex;
    },
    onRollback: (restoredContainers, preferredCookieStoreId) => {
      allContainers = restoredContainers;
      shortcutChars = computeUniqueShortcutChars(allContainers);
      renderCurrentList(preferredCookieStoreId);
    },
    setErrorMessage,
    focusSearchInput,
    animateDomMove: dragReorder.animateMove,
    syncItemIndices: listRenderer.syncItemIndices,
  });

  function applyFilter(event) {
    if (client.isSettled() || unavailableReason) {
      return;
    }
    dragReorder.cancelActiveDrag({ announce: false });
    const query = searchInput.value;
    const hasQuery = query.trim().length > 0;
    filteredContainers = filterContainers(allContainers, query);
    activeIndex = filteredContainers.length > 0 ? 0 : -1;
    listRenderer.render(filteredContainers, activeIndex, {
      shortcutChars: getActiveShortcutChars(hasQuery),
      reorderable: reorderCoordinator.canReorder(hasQuery),
    });

    const composing = isComposing || Boolean(event?.isComposing);
    if (
      autoOpenSingleMatch &&
      hasQuery &&
      !composing &&
      filteredContainers.length === 1
    ) {
      announcer.clear();
      pickContainer(filteredContainers[0].cookieStoreId);
      return;
    }

    announcer.announceFilterCount(filteredContainers.length, hasQuery);
  }

  function handleCompositionStart() {
    isComposing = true;
  }

  function handleCompositionEnd() {
    isComposing = false;
    applyFilter();
  }

  const handleKeyDown = createKeyboardHandler({
    doc,
    searchInput,
    settingsBtn,
    toggleBtn,
    regroupBtn,
    focusSearchInput,
    getItemCount: () => filteredContainers.length,
    onMove(delta) {
      activeIndex = getNextIndex(activeIndex, delta, filteredContainers.length);
      listRenderer.updateActiveHighlight(activeIndex, { scroll: true });
    },
    onReorder: reorderCoordinator.handleKeyboardReorder,
    onJump(edge) {
      activeIndex = edge === "start" ? 0 : filteredContainers.length - 1;
      listRenderer.updateActiveHighlight(activeIndex, { scroll: true });
    },
    onConfirm() {
      if (activeIndex >= 0 && filteredContainers[activeIndex]) {
        pickContainer(filteredContainers[activeIndex].cookieStoreId);
      }
    },
    onCancelDrag: () => dragReorder.cancelActiveDrag(),
    onCancel: () => client.cancelEscape(),
  });

  const listeners = createListenerRegistry();
  listeners.addDom(searchInput, "input", applyFilter);
  listeners.addDom(searchInput, "compositionstart", handleCompositionStart);
  listeners.addDom(searchInput, "compositionend", handleCompositionEnd);
  listeners.addDom(settingsBtn, "click", client.openSettings);
  listeners.addDom(toggleBtn, "click", handleToggleClick);
  listeners.addDom(regroupBtn, "click", client.regroupCurrentWindow);
  listeners.addEvent(browserApi?.storage?.onChanged, handleStorageChanged);
  listeners.addDom(doc, "keydown", handleKeyDown);
  listeners.addDom(win, "focus", focusSearchInput);

  focusSearchInput();
  if (typeof win.requestAnimationFrame === "function") {
    win.requestAnimationFrame(focusSearchInput);
  }

  const scheduleTimeout =
    typeof win.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
  const cancelTimeout =
    typeof win.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;

  focusTimerId = scheduleTimeout(() => {
    focusTimerId = null;
    if (
      doc.activeElement !== settingsBtn &&
      (!toggleBtn || doc.activeElement !== toggleBtn) &&
      (!regroupBtn || doc.activeElement !== regroupBtn)
    ) {
      focusSearchInput();
    }
  }, FOCUS_FALLBACK_DELAY_MS);

  function cleanup() {
    destroyed = true;
    if (focusTimerId !== null) {
      cancelTimeout(focusTimerId);
      focusTimerId = null;
    }
    dragReorder.destroy();
    announcer.clear();
    listeners.clear();
  }

  const loaded = await client.loadState();
  if (!loaded) {
    cleanup();
    win.close?.();
    return null;
  }

  extensionEnabled =
    loaded.extensionEnabled ?? Boolean(DEFAULT_SETTINGS[STORAGE_KEY_EXTENSION_ENABLED]);
  renderExtensionToggle();

  if (loaded.unavailableReason) {
    unavailableReason = loaded.unavailableReason;
    allContainers = [];
    filteredContainers = [];
    shortcutChars = new Map();
    activeIndex = -1;
    autoOpenSingleMatch = false;
    groupTabsByContainer = Boolean(loaded.groupTabsByContainer);
    renderRegroupButton();

    if (searchInput) {
      searchInput.disabled = true;
      searchInput.setAttribute?.("aria-disabled", "true");
    }
    listRenderer.render([], -1);

    const message = UNAVAILABLE_MESSAGES[unavailableReason] ?? DEFAULT_EMPTY_STATE_TEXT;
    if (emptyStateEl) {
      emptyStateEl.textContent = message;
      emptyStateEl.hidden = false;
    }
    announcer.announceImmediate(message);
  } else {
    unavailableReason = null;
    if (searchInput) {
      searchInput.disabled = false;
      searchInput.removeAttribute?.("aria-disabled");
    }
    if (emptyStateEl) {
      emptyStateEl.textContent = DEFAULT_EMPTY_STATE_TEXT;
    }

    allContainers = loaded.containers;
    shortcutChars = computeUniqueShortcutChars(allContainers);
    autoOpenSingleMatch = loaded.autoOpenSingleMatch;
    groupTabsByContainer = Boolean(loaded.groupTabsByContainer);
    renderRegroupButton();

    if (!loaded.isPreview && searchInput.value.length > 0) {
      applyFilter();
    } else {
      filteredContainers = allContainers.slice();
      activeIndex = filteredContainers.length > 0 ? 0 : -1;
      listRenderer.render(filteredContainers, activeIndex, {
        shortcutChars: getActiveShortcutChars(false),
        reorderable: reorderCoordinator.canReorder(false),
      });
    }

    if (!loaded.isPreview && !client.isSettled()) {
      focusSearchInput();
    }
  }

  return {
    getState: () => ({
      allContainers,
      filteredContainers,
      activeIndex,
      autoOpenSingleMatch,
      groupTabsByContainer,
      unavailableReason,
      extensionEnabled,
    }),
    destroy: cleanup,
  };
}

if (typeof document !== "undefined" && document.getElementById("container-search")) {
  createPickerController();
}
