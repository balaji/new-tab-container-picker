import { normalizeContainerShortcutsMap } from "../lib/container-shortcuts.js";
import {
  createContainerIdentity,
  createDefaultContainer,
  DEFAULT_CONTAINER_COLORS,
  DEFAULT_CONTAINER_ICONS,
  DEFAULT_COOKIE_STORE_ID,
  getAvailableContainers,
  getSupportedContainerOptions,
  moveContainerPosition,
  removeContainerIdentity,
  updateContainerIdentity,
} from "../lib/containers.js";
import {
  loadSettings,
  STORAGE_KEY_CONTAINER_SHORTCUTS,
  saveSettings,
} from "../lib/settings.js";
import { parseHttpUrl } from "../lib/tab-detection.js";
import { createPreviewContainerStore } from "./preview-data.js";

export const OPEN_TAB_ERROR_MESSAGE =
  "Couldn\u2019t open the tab. Try again or choose another container.";

function buildLoadedState(overrides = {}) {
  return {
    containers: [],
    autoOpenSingleMatch: false,
    groupTabsByContainer: false,
    extensionEnabled: true,
    containerShortcuts: {},
    unavailableReason: null,
    isPreview: false,
    ...overrides,
  };
}

async function sendRuntimeMessage(browserApi, message) {
  if (typeof browserApi?.runtime?.sendMessage !== "function") {
    return;
  }
  try {
    await browserApi.runtime.sendMessage(message);
  } catch {
    // Proceed even if messaging is unavailable
  }
}

/**
 * Manage picker state loading, settled guard, and tab creation for both
 * native toolbar popups and in-tab (?mode=tab) new-tab replacement.
 * The picker is only dismissed after the replacement tab was created, so a
 * pending external link (?url=) is never silently dropped.
 * @param {{
 *   browserApi?: object,
 *   win: Window,
 *   announcer: { clear: () => void, announceImmediate: (text: string) => void },
 *   onPreviewReset?: () => void,
 *   onError?: (message: string) => void,
 * }} deps
 */
export function createPickerClient({
  browserApi,
  win,
  announcer,
  onPreviewReset,
  onError,
}) {
  const params = new URLSearchParams(win.location?.search ?? "");
  const isInTabMode = params.get("mode") === "tab";
  const targetUrl = parseHttpUrl(params.get("url"));
  const isPreviewMode =
    !browserApi?.contextualIdentities && params.get("preview") === "1";
  const canReorder =
    isPreviewMode || typeof browserApi?.contextualIdentities?.move === "function";
  const canManage =
    isPreviewMode ||
    (typeof browserApi?.contextualIdentities?.create === "function" &&
      typeof browserApi?.contextualIdentities?.update === "function" &&
      typeof browserApi?.contextualIdentities?.remove === "function");

  let settled = false;
  let reorderQueue = Promise.resolve();
  const previewStore = isPreviewMode ? createPreviewContainerStore() : null;

  /**
   * Re-enable the picker after a failed tab creation and surface the error.
   */
  function reportOpenFailure() {
    settled = false;
    announcer.announceImmediate(OPEN_TAB_ERROR_MESSAGE);
    onError?.(OPEN_TAB_ERROR_MESSAGE);
  }

  async function closeInTabOrWindow(existingTab) {
    if (isInTabMode) {
      let targetTab = existingTab;
      if (!targetTab) {
        try {
          targetTab = await browserApi?.tabs?.getCurrent?.();
        } catch {
          targetTab = null;
        }
      }
      if (
        typeof targetTab?.id === "number" &&
        typeof browserApi?.tabs?.remove === "function"
      ) {
        try {
          await browserApi.tabs.remove(targetTab.id);
          return;
        } catch {
          // Fall back to win.close if tab removal fails
        }
      }
    }
    win.close?.();
  }

  const allowTargetUrlNavigation = (cookieStoreId) =>
    targetUrl
      ? sendRuntimeMessage(browserApi, {
          type: "allow-external-url",
          url: targetUrl,
          cookieStoreId: cookieStoreId ?? DEFAULT_COOKIE_STORE_ID,
        })
      : Promise.resolve();

  const expectOwnNewTab = () =>
    sendRuntimeMessage(browserApi, { type: "expect-own-new-tab" });

  async function replaceCurrentPickerTab(createTabProps) {
    let currentTab = null;
    try {
      currentTab = await browserApi?.tabs?.getCurrent?.();
    } catch {
      // Fallback to creating tab without current index/id
    }

    const props = { ...createTabProps, active: true };
    if (targetUrl) {
      props.url = targetUrl;
    }
    if (currentTab && typeof currentTab.windowId === "number") {
      props.windowId = currentTab.windowId;
    }
    if (currentTab && typeof currentTab.index === "number") {
      props.index = currentTab.index;
    }
    const currentIsDefault =
      !currentTab?.cookieStoreId ||
      currentTab.cookieStoreId === DEFAULT_COOKIE_STORE_ID;
    const targetIsDefault =
      !props.cookieStoreId || props.cookieStoreId === DEFAULT_COOKIE_STORE_ID;
    if (targetIsDefault && currentIsDefault && typeof currentTab?.id === "number") {
      props.openerTabId = currentTab.id;
    }

    if (targetUrl && props.openerTabId === undefined) {
      await allowTargetUrlNavigation(props.cookieStoreId);
    }

    try {
      await browserApi?.tabs?.create?.(props);
    } catch {
      // Keep the picker (and any pending target URL) so the user can retry
      return false;
    }
    await closeInTabOrWindow(currentTab);
    return true;
  }

  /**
   * Load containers, settings, and availability state directly from Firefox APIs or preview fixtures.
   * @returns {Promise<{
   *   containers: Array<object>,
   *   autoOpenSingleMatch: boolean,
   *   groupTabsByContainer: boolean,
   *   extensionEnabled: boolean,
   *   containerShortcuts: Record<string, string>,
   *   unavailableReason: "private-window" | "containers-disabled" | null,
   *   isPreview: boolean,
   * }>}
   */
  async function loadState() {
    if (isPreviewMode) {
      return buildLoadedState({
        containers: previewStore.list(),
        autoOpenSingleMatch: params.get("autoOpen") === "1",
        groupTabsByContainer: params.get("groupTabs") === "1",
        containerShortcuts: previewStore.getShortcuts(),
        isPreview: true,
      });
    }

    try {
      const currentWin = await browserApi?.windows?.getCurrent?.();
      if (currentWin?.incognito === true) {
        return buildLoadedState({ unavailableReason: "private-window" });
      }
    } catch {
      // Ignore windows.getCurrent failures and continue loading containers
    }

    const [{ enabled, containers }, settings] = await Promise.all([
      getAvailableContainers(browserApi?.contextualIdentities),
      loadSettings(browserApi?.storage?.local),
    ]);

    const sharedSettings = {
      autoOpenSingleMatch: Boolean(settings.autoOpenSingleMatch),
      groupTabsByContainer: Boolean(settings.groupTabsByContainer),
      extensionEnabled: settings.extensionEnabled !== false,
      containerShortcuts: { ...(settings.containerShortcuts ?? {}) },
    };

    if (!enabled) {
      return buildLoadedState({
        ...sharedSettings,
        unavailableReason: "containers-disabled",
      });
    }

    return buildLoadedState({ ...sharedSettings, containers });
  }

  /**
   * Open a new tab in the selected container (or Default).
   * @param {string} cookieStoreId
   * @param {string} [containerName]
   */
  async function pickContainer(cookieStoreId, containerName) {
    if (settled) {
      return;
    }
    settled = true;
    announcer.clear();

    if (isPreviewMode) {
      if (containerName) {
        announcer.announceImmediate(`Preview selected: ${containerName}`);
      }
      settled = false;
      return;
    }

    const createProps = {
      cookieStoreId: cookieStoreId || DEFAULT_COOKIE_STORE_ID,
    };

    if (isInTabMode) {
      if (!(await replaceCurrentPickerTab(createProps))) {
        reportOpenFailure();
      }
      return;
    }

    const popupCreateProps = targetUrl
      ? { ...createProps, url: targetUrl, active: true }
      : { ...createProps, active: true };

    if (targetUrl) {
      await allowTargetUrlNavigation(createProps.cookieStoreId);
    } else if (
      createProps.cookieStoreId === DEFAULT_COOKIE_STORE_ID &&
      typeof browserApi?.runtime?.sendMessage === "function"
    ) {
      await expectOwnNewTab();
    }

    try {
      await browserApi?.tabs?.create?.(popupCreateProps);
    } catch {
      // Keep the popup open so the user can retry or pick another container
      reportOpenFailure();
      return;
    }
    win.close?.();
  }

  /**
   * Close the popup on Escape, or replace an in-tab picker with a native Default new tab.
   */
  async function cancelEscape() {
    if (settled) {
      return;
    }
    settled = true;
    announcer.clear();

    if (isPreviewMode) {
      settled = false;
      onPreviewReset?.();
      return;
    }

    if (isInTabMode) {
      if (
        !(await replaceCurrentPickerTab({
          cookieStoreId: DEFAULT_COOKIE_STORE_ID,
        }))
      ) {
        reportOpenFailure();
      }
      return;
    }

    win.close?.();
  }

  /**
   * Open extension preferences and dismiss the picker (or announce unavailable in preview mode).
   * When an external link is pending, the in-tab picker stays open so the link is not lost.
   */
  async function openSettings() {
    if (settled) {
      return;
    }

    if (isPreviewMode) {
      announcer.announceImmediate("Preview mode: settings unavailable");
      return;
    }

    if (isInTabMode && targetUrl) {
      try {
        await browserApi?.runtime?.openOptionsPage?.();
      } catch {
        // Ignore openOptionsPage failures; the picker remains usable
      }
      return;
    }

    settled = true;
    announcer.clear();

    try {
      await browserApi?.runtime?.openOptionsPage?.();
    } catch {
      // Ignore openOptionsPage failures
    } finally {
      await closeInTabOrWindow(null);
    }
  }

  /**
   * Regroup and re-sort container tabs in the current window, then close the popup.
   * When an external link is pending in-tab, keep the picker open so the link is not lost.
   */
  async function regroupCurrentWindow() {
    if (settled) {
      return;
    }

    if (isPreviewMode) {
      announcer.announceImmediate("Preview: container tabs regrouped");
      return;
    }

    let windowId;
    try {
      const currentWin = await browserApi?.windows?.getCurrent?.();
      windowId = currentWin?.id;
    } catch {
      // Fallback to active window in background
    }

    await sendRuntimeMessage(browserApi, { type: "regroup-current-window", windowId });

    if (isInTabMode && targetUrl) {
      announcer.announceImmediate("Container tabs regrouped");
      return;
    }

    settled = true;
    announcer.clear();
    await closeInTabOrWindow(null);
  }

  /**
   * Persist a container reorder sequentially via Firefox's contextualIdentities.move API.
   * @param {string} cookieStoreId
   * @param {number} targetIndex
   * @returns {Promise<{ ok: boolean, unsupported?: boolean }>}
   */
  function reorderContainer(cookieStoreId, targetIndex) {
    if (isPreviewMode) {
      return Promise.resolve(previewStore.move(cookieStoreId, targetIndex));
    }
    const run = reorderQueue.then(() =>
      moveContainerPosition(
        browserApi?.contextualIdentities,
        cookieStoreId,
        targetIndex
      )
    );
    reorderQueue = run.then(
      () => {},
      () => {}
    );
    return run;
  }

  /**
   * Re-query the current container list from Firefox (or preview fixtures).
   * @param {{ allowEmpty?: boolean }} [options]
   * @returns {Promise<Array<object> | null>}
   */
  async function reloadContainers({ allowEmpty = false } = {}) {
    if (isPreviewMode) {
      return previewStore.list();
    }
    const { enabled, containers } = await getAvailableContainers(
      browserApi?.contextualIdentities
    );
    if (enabled) {
      return containers;
    }
    if (allowEmpty && typeof browserApi?.contextualIdentities?.query === "function") {
      try {
        const raw = await browserApi.contextualIdentities.query({});
        if (Array.isArray(raw) && raw.length === 0) {
          return [createDefaultContainer()];
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  function getContainerOptions() {
    if (isPreviewMode) {
      return Promise.resolve({
        colors: DEFAULT_CONTAINER_COLORS,
        icons: DEFAULT_CONTAINER_ICONS,
      });
    }
    return getSupportedContainerOptions(browserApi?.contextualIdentities);
  }

  function createContainer(details) {
    return isPreviewMode
      ? Promise.resolve(previewStore.create(details))
      : createContainerIdentity(browserApi?.contextualIdentities, details);
  }

  function updateContainer(cookieStoreId, details) {
    return isPreviewMode
      ? Promise.resolve(previewStore.update(cookieStoreId, details))
      : updateContainerIdentity(
          browserApi?.contextualIdentities,
          cookieStoreId,
          details
        );
  }

  function removeContainer(cookieStoreId) {
    return isPreviewMode
      ? Promise.resolve(previewStore.remove(cookieStoreId))
      : removeContainerIdentity(browserApi?.contextualIdentities, cookieStoreId);
  }

  async function saveContainerShortcuts(nextShortcuts) {
    const normalized = normalizeContainerShortcutsMap(nextShortcuts);
    if (isPreviewMode) {
      return previewStore.saveShortcuts(normalized);
    }
    try {
      const saved = await saveSettings(browserApi?.storage?.local, {
        [STORAGE_KEY_CONTAINER_SHORTCUTS]: normalized,
      });
      return saved ? { ok: true, containerShortcuts: normalized } : { ok: false };
    } catch {
      return { ok: false };
    }
  }

  return {
    isInTabMode,
    isPreviewMode,
    canReorder,
    canManage,
    targetUrl,
    isSettled: () => settled,
    loadState,
    pickContainer,
    cancelEscape,
    openSettings,
    regroupCurrentWindow,
    reorderContainer,
    reloadContainers,
    getContainerOptions,
    createContainer,
    updateContainer,
    removeContainer,
    saveContainerShortcuts,
  };
}
