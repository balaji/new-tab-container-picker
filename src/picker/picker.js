import { createListenerRegistry } from "../lib/async.js";
import {
  findCustomShortcutMatch,
  resolveContainerShortcuts,
} from "../lib/container-shortcuts.js";
import { filterContainers, getNextIndex } from "../lib/filter.js";
import {
  applySettingsChanges,
  DEFAULT_SETTINGS,
  STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH,
  STORAGE_KEY_CONTAINER_SHORTCUTS,
  STORAGE_KEY_EXTENSION_ENABLED,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  saveSettings,
} from "../lib/settings.js";
import { createStatusAnnouncer } from "./announcer.js";
import { createContainerManager } from "./container-manager.js";
import { createKeyboardHandler } from "./keyboard-handler.js";
import { createListRenderer } from "./list-renderer.js";
import { createPickerClient } from "./picker-client.js";

const FOCUS_FALLBACK_DELAY_MS = 50;
const DEFAULT_EMPTY_STATE_TEXT = "No matching containers";

export const UNAVAILABLE_MESSAGES = Object.freeze({
  "private-window": "Container tabs aren\u2019t available in Private Windows.",
  "containers-disabled":
    "Container Tabs are disabled or no containers exist. Enable Container Tabs in Firefox Settings (General \u2192 Tabs).",
});

function applyTargetUrl(doc, targetUrl) {
  if (!targetUrl) return;
  const banner = doc.getElementById("target-url-banner");
  const textEl = doc.getElementById("target-url-text");
  if (banner) {
    banner.hidden = false;
    banner.setAttribute?.("title", targetUrl);
  }
  if (textEl) textEl.textContent = targetUrl;
  try {
    const { host } = new URL(targetUrl);
    if (host) doc.title = `Open ${host} in Container`;
  } catch {
    // Keep default document title
  }
}

/**
 * Initialize and control the container picker toolbar popup UI.
 * @param {{ browserApi?: object, doc?: Document, win?: Window }} [deps]
 */
export async function createPickerController(deps = {}) {
  const doc = deps.doc ?? document;
  const win = deps.win ?? window;
  const browserApi = deps.browserApi ?? globalThis.browser;
  const byId = (id) => doc.getElementById(id);

  const searchInput = byId("container-search");
  const listEl = byId("container-list");
  const emptyStateEl = byId("empty-state");
  const announcerEl = byId("status-announcer");
  const settingsBtn = byId("open-settings");
  const toggleBtn = byId("extension-toggle");
  const pickerHeader = byId("picker-header");
  const manageBtn = byId("manage-containers");
  const regroupBtn = byId("regroup-tabs");
  const errorEl = byId("picker-error");

  let allContainers = [];
  let filteredContainers = [];
  let customShortcuts = {};
  let shortcutChars = new Map();
  let activeCustomShortcutChars = new Map();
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
    if (hasQuery) {
      return null;
    }
    if (autoOpenSingleMatch) {
      return shortcutChars;
    }
    return activeCustomShortcutChars.size > 0 ? activeCustomShortcutChars : null;
  }

  function renderList(hasQuery) {
    listRenderer.render(filteredContainers, activeIndex, {
      shortcutChars: getActiveShortcutChars(hasQuery),
    });
  }

  function focusSearchInput() {
    if (
      !destroyed &&
      !unavailableReason &&
      !containerManager?.isOpen() &&
      !client.isSettled() &&
      searchInput &&
      !searchInput.disabled
    ) {
      searchInput.focus?.();
    }
  }

  function setErrorMessage(message) {
    if (!errorEl) return;
    errorEl.textContent = message ?? "";
    errorEl.hidden = !message;
  }

  function renderHeaderBar() {
    if (regroupBtn) {
      regroupBtn.hidden = !(
        groupTabsByContainer &&
        extensionEnabled &&
        !unavailableReason
      );
    }
    if (manageBtn) manageBtn.hidden = !(client.canManage && !unavailableReason);
    if (pickerHeader) {
      pickerHeader.hidden =
        Boolean(manageBtn?.hidden ?? true) && Boolean(regroupBtn?.hidden ?? true);
    }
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
    renderHeaderBar();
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
      renderHeaderBar();
      setErrorMessage("Couldn\u2019t save the advanced features setting. Try again.");
    }
  }

  function handleStorageChanged(changes, areaName) {
    if (areaName !== "local" || !changes) return;
    const { next, changedKeys } = applySettingsChanges(
      {
        [STORAGE_KEY_EXTENSION_ENABLED]: extensionEnabled,
        [STORAGE_KEY_GROUP_BY_CONTAINER]: groupTabsByContainer,
        [STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]: autoOpenSingleMatch,
        [STORAGE_KEY_CONTAINER_SHORTCUTS]: customShortcuts,
      },
      changes
    );
    if (changedKeys.has(STORAGE_KEY_EXTENSION_ENABLED)) {
      extensionEnabled = Boolean(next[STORAGE_KEY_EXTENSION_ENABLED]);
      renderExtensionToggle();
      renderHeaderBar();
    }
    if (changedKeys.has(STORAGE_KEY_GROUP_BY_CONTAINER)) {
      groupTabsByContainer = Boolean(next[STORAGE_KEY_GROUP_BY_CONTAINER]);
      renderHeaderBar();
    }
    if (changedKeys.has(STORAGE_KEY_CONTAINER_SHORTCUTS)) {
      customShortcuts =
        /** @type {Record<string, string>} */ (
          next[STORAGE_KEY_CONTAINER_SHORTCUTS]
        ) ?? {};
      syncShortcuts();
      containerManager.onShortcutsChanged?.();
    }
    if (
      changedKeys.has(STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH) ||
      changedKeys.has(STORAGE_KEY_CONTAINER_SHORTCUTS)
    ) {
      if (changedKeys.has(STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH)) {
        autoOpenSingleMatch = Boolean(next[STORAGE_KEY_AUTO_OPEN_SINGLE_MATCH]);
      }
      if (!unavailableReason && !client.isSettled() && allContainers.length > 0) {
        renderCurrentList();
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
  applyTargetUrl(doc, client.targetUrl);

  function pickContainer(cookieStoreId) {
    setErrorMessage("");
    const chosen = allContainers.find((c) => c.cookieStoreId === cookieStoreId);
    return client.pickContainer(cookieStoreId, chosen?.name);
  }

  function syncShortcuts() {
    const resolved = resolveContainerShortcuts(allContainers, customShortcuts);
    shortcutChars = resolved.merged;
    activeCustomShortcutChars = resolved.custom;
  }

  function setContainers(nextContainers) {
    allContainers = nextContainers;
    syncShortcuts();
  }

  function renderCurrentList(preferredCookieStoreId = null) {
    const query = searchInput?.value ?? "";
    const hasQuery = query.trim().length > 0;
    filteredContainers = hasQuery
      ? filterContainers(allContainers, query, customShortcuts)
      : allContainers.slice();
    if (filteredContainers.length === 0) {
      activeIndex = -1;
    } else {
      const idx = preferredCookieStoreId
        ? filteredContainers.findIndex(
            (c) => c.cookieStoreId === preferredCookieStoreId
          )
        : -1;
      activeIndex =
        idx >= 0
          ? idx
          : Math.min(Math.max(activeIndex, 0), filteredContainers.length - 1);
    }
    renderList(hasQuery);
  }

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
  });

  const containerManager = createContainerManager({
    doc,
    win,
    client,
    announcer,
    getContainers: () => allContainers,
    getCustomShortcuts: () => customShortcuts,
    getResolvedShortcuts: () => ({
      merged: shortcutChars,
      custom: activeCustomShortcutChars,
    }),
    onContainersChanged(nextContainers) {
      setContainers(nextContainers);
      renderCurrentList();
      renderHeaderBar();
    },
    onShortcutsChanged(nextShortcuts) {
      customShortcuts = nextShortcuts ?? {};
      syncShortcuts();
      renderCurrentList();
    },
    onClose({ restoreFocus }) {
      if (restoreFocus) {
        if (manageBtn && !manageBtn.hidden) manageBtn.focus?.();
        else focusSearchInput();
      }
    },
    setErrorMessage,
  });

  function applyFilter(event) {
    if (client.isSettled() || unavailableReason) {
      return;
    }
    const query = searchInput.value;
    const hasQuery = query.trim().length > 0;
    filteredContainers = filterContainers(allContainers, query, customShortcuts);
    activeIndex = filteredContainers.length > 0 ? 0 : -1;
    renderList(hasQuery);

    const composing = isComposing || Boolean(event?.isComposing);
    const customMatch = hasQuery
      ? findCustomShortcutMatch(allContainers, query, customShortcuts)
      : null;
    if (autoOpenSingleMatch && hasQuery && !composing) {
      const autoTarget =
        customMatch ??
        (filteredContainers.length === 1 ? filteredContainers[0] : null);
      if (autoTarget) {
        announcer.clear();
        pickContainer(autoTarget.cookieStoreId);
        return;
      }
    }

    announcer.announceFilterCount(filteredContainers.length, hasQuery);
  }

  const handleKeyDown = createKeyboardHandler({
    doc,
    searchInput,
    settingsBtn,
    toggleBtn,
    regroupBtn,
    manageBtn,
    isSuspended: () => containerManager.isOpen(),
    onEscapeSuspended: () => containerManager.handleEscape(),
    focusSearchInput,
    getItemCount: () => filteredContainers.length,
    onMove(delta) {
      activeIndex = getNextIndex(activeIndex, delta, filteredContainers.length);
      listRenderer.updateActiveHighlight(activeIndex, { scroll: true });
    },
    onJump(edge) {
      activeIndex = edge === "start" ? 0 : filteredContainers.length - 1;
      listRenderer.updateActiveHighlight(activeIndex, { scroll: true });
    },
    onConfirm() {
      if (activeIndex >= 0 && filteredContainers[activeIndex]) {
        pickContainer(filteredContainers[activeIndex].cookieStoreId);
      }
    },
    onCancel: () => client.cancelEscape(),
  });

  const listeners = createListenerRegistry();
  listeners.addDom(searchInput, "input", applyFilter);
  listeners.addDom(searchInput, "compositionstart", () => {
    isComposing = true;
  });
  listeners.addDom(searchInput, "compositionend", () => {
    isComposing = false;
    applyFilter();
  });
  listeners.addDom(settingsBtn, "click", client.openSettings);
  listeners.addDom(toggleBtn, "click", handleToggleClick);
  listeners.addDom(regroupBtn, "click", client.regroupCurrentWindow);
  listeners.addDom(manageBtn, "click", () => {
    if (unavailableReason || !client.canManage) return;
    containerManager.open();
  });
  listeners.addEvent(browserApi?.storage?.onChanged, handleStorageChanged);
  listeners.addDom(doc, "keydown", handleKeyDown);
  listeners.addDom(win, "focus", focusSearchInput);

  focusSearchInput();
  win.requestAnimationFrame?.(focusSearchInput);

  const scheduleTimeout = win.setTimeout?.bind(win) ?? setTimeout;
  const cancelTimeout = win.clearTimeout?.bind(win) ?? clearTimeout;

  focusTimerId = scheduleTimeout(() => {
    focusTimerId = null;
    const actionFocused = [settingsBtn, toggleBtn, regroupBtn, manageBtn].some(
      (el) => Boolean(el) && doc.activeElement === el
    );
    if (!containerManager.isOpen() && !actionFocused) {
      focusSearchInput();
    }
  }, FOCUS_FALLBACK_DELAY_MS);

  function cleanup() {
    destroyed = true;
    if (focusTimerId !== null) {
      cancelTimeout(focusTimerId);
      focusTimerId = null;
    }
    containerManager.destroy();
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
  groupTabsByContainer = Boolean(loaded.groupTabsByContainer);
  unavailableReason = loaded.unavailableReason ?? null;
  renderHeaderBar();

  if (unavailableReason) {
    allContainers = [];
    filteredContainers = [];
    shortcutChars = new Map();
    activeCustomShortcutChars = new Map();
    activeIndex = -1;
    autoOpenSingleMatch = false;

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
    if (searchInput) {
      searchInput.disabled = false;
      searchInput.removeAttribute?.("aria-disabled");
    }
    if (emptyStateEl) emptyStateEl.textContent = DEFAULT_EMPTY_STATE_TEXT;

    customShortcuts = loaded.containerShortcuts ?? {};
    setContainers(loaded.containers);
    autoOpenSingleMatch = loaded.autoOpenSingleMatch;

    if (!loaded.isPreview && searchInput.value.length > 0) {
      applyFilter();
    } else {
      filteredContainers = allContainers.slice();
      activeIndex = filteredContainers.length > 0 ? 0 : -1;
      renderList(false);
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
      containerShortcuts: { ...customShortcuts },
      isManaging: containerManager.isOpen(),
    }),
    destroy: cleanup,
  };
}

if (typeof document !== "undefined" && document.getElementById("container-search")) {
  createPickerController();
}
