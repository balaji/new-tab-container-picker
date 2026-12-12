import { createActiveTabTracker } from "./background/active-tab-tracker.js";
import { isOwnPickerUrl } from "./background/browser-actions.js";
import { createClosedSessionCleaner } from "./background/closed-session-cleaner.js";
import { createContainerGrouper } from "./background/container-grouper.js";
import { createExistingTabMatcher } from "./background/existing-tab-matcher.js";
import { createExternalLinkWatcher } from "./background/external-link-watcher.js";
import { createMessageRouter } from "./background/message-router.js";
import { createPermissionsController } from "./background/permissions-controller.js";
import { createPickerLauncher } from "./background/picker-launcher.js";
import { createRedirectTracker } from "./background/redirect-tracker.js";
import { createSessionRestoreTracker } from "./background/session-restore-tracker.js";
import { createSettingsState } from "./background/settings-state.js";
import { createTabWatcher } from "./background/tab-watcher.js";
import { createListenerRegistry, createOnceLatch } from "./lib/async.js";
import {
  STORAGE_KEY_CONTAINER_GROUP_ORDER,
  STORAGE_KEY_EXTENSION_ENABLED,
  STORAGE_KEY_GROUP_BY_CONTAINER,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
} from "./lib/settings.js";
import { classifyTabUrl, getEffectiveTabUrl } from "./lib/tab-detection.js";

/**
 * Create and wire the background controller for optional Cmd+T in-tab interception,
 * optional external-link interception, container tab grouping, and closed picker cleanup.
 * @param {object} browserApi
 * @param {{
 *   pendingTimeoutMs?: number,
 *   candidateTtlMs?: number,
 *   coldCreateGraceMs?: number,
 *   debugLog?: (event: string, data?: Record<string, unknown>) => void,
 * }} [options]
 */
export function createBackgroundController(browserApi, options = {}) {
  let sessionsListenerAttached = false;
  const listeners = createListenerRegistry();
  const debugLog = typeof options.debugLog === "function" ? options.debugLog : () => {};

  const settingsState = createSettingsState(browserApi);
  const sessionRestoreTracker = createSessionRestoreTracker(browserApi);
  const closedSessionCleaner = createClosedSessionCleaner(browserApi, {
    onSessionForgotten: (key) => sessionRestoreTracker.markSessionForgotten(key),
    onRecentSnapshot: (remaining) => sessionRestoreTracker.updateSnapshot(remaining),
  });

  const tabWatcher = createTabWatcher(browserApi, {
    isEnabled: () => settingsState.isNewTabModeEnabled(),
    onNewTabDetected: (tab) => pickerLauncher.handleNewTab(tab),
    pendingTimeoutMs: options.pendingTimeoutMs,
  });

  const activeTabTracker = createActiveTabTracker(browserApi, {
    isInheritModeEnabled: () => settingsState.isNewTabInheritModeEnabled(),
    isTabIgnored: (tabId) => tabWatcher.isTabIgnored(tabId),
  });

  const containerGrouper = createContainerGrouper(browserApi, {
    isEnabled: () => settingsState.isGroupByContainerEnabled(),
    getOrderMode: () => settingsState.getContainerGroupOrder(),
    debugLog,
  });

  const settingsLatch = createOnceLatch(async () => {
    await settingsState.init();
    await permissionsController.updateActionBadge();
  });

  const externalLinkWatcher = createExternalLinkWatcher(browserApi, {
    isEnabled: () => settingsState.isExternalLinkModeEnabled(),
    isInitialized: () => settingsLatch.isReady(),
    isTabIgnored: (tabId) => tabWatcher.isTabIgnored(tabId),
    isRestoredTab: (details) => sessionRestoreTracker.isRestoredTab(details),
    onTabSettled: (tabId) => sessionRestoreTracker.markTabSeen(tabId),
    onExternalLinkDetected: (details) => pickerLauncher.openExternalLinkPicker(details),
    debugLog,
    candidateTtlMs: options.candidateTtlMs,
    coldCreateGraceMs: options.coldCreateGraceMs,
  });

  const redirectTracker = createRedirectTracker(browserApi, {
    isEnabled: () => settingsState.isFocusExistingTabEnabled(),
  });
  const existingTabMatcher = createExistingTabMatcher({
    browserApi,
    redirectTracker,
  });

  const pickerLauncher = createPickerLauncher({
    browserApi,
    settingsState,
    tabWatcher,
    activeTabTracker,
    externalLinkWatcher,
    closedSessionCleaner,
    existingTabMatcher,
    debugLog,
  });

  const onBeforeRequest = async (details) => {
    const wasReady = settingsLatch.isReady();
    await settingsLatch.ensure();
    return externalLinkWatcher.handleBeforeRequest(details, {
      allowColdFallback: !wasReady,
    });
  };

  const onBeforeRedirect = (details) => {
    redirectTracker.handleBeforeRedirect(details);
  };

  const permissionsController = createPermissionsController({
    browserApi,
    settingsState,
    externalLinkWatcher,
    onBeforeRequest,
    onBeforeRedirect,
    debugLog,
  });

  async function stampExistingTabs() {
    await sessionRestoreTracker.stampOpenTabs((tab) => {
      const effectiveUrl = getEffectiveTabUrl(tab);
      return (
        externalLinkWatcher.hasCandidateTab(tab.id) ||
        classifyTabUrl(effectiveUrl) === "pending" ||
        isOwnPickerUrl(browserApi.runtime, effectiveUrl)
      );
    });
  }

  const initLatch = createOnceLatch(async () => {
    await settingsLatch.ensure();
    await Promise.all([
      closedSessionCleaner.purge(),
      stampExistingTabs(),
      activeTabTracker.init(),
      permissionsController.verifyTabsPermission(),
      permissionsController.verifyExternalLinkPermissions(),
      containerGrouper.init(),
    ]);
  });

  const onSessionsChanged = async () => {
    // Do not await initLatch.ensure(): initLatch itself invokes purge(),
    // which can trigger sessions.onChanged before initialization settles.
    await closedSessionCleaner.purge();
  };

  function attachSessionsListener() {
    if (
      sessionsListenerAttached ||
      typeof browserApi.sessions?.onChanged?.addListener !== "function"
    ) {
      return;
    }
    listeners.addEvent(browserApi.sessions.onChanged, onSessionsChanged);
    sessionsListenerAttached = true;
  }

  const onRuntimeMessage = createMessageRouter({
    browserApi,
    settingsState,
    ensureSettingsReady: () => settingsLatch.ensure(),
    tabWatcher,
    externalLinkWatcher,
    containerGrouper,
  });

  function registerListeners() {
    // Register webRequest.onBeforeRequest synchronously at top level whenever
    // the optional permission is granted so Firefox MV3 persists it across event-page
    // suspensions and blocks incoming external links before async startup settles.
    const attachedSync = permissionsController.attachWebRequestListener();
    debugLog("init:sync-webrequest", { attached: attachedSync });

    listeners.addEvent(browserApi.tabs?.onCreated, async (tab) => {
      // Track synchronously before any await so webRequest.onBeforeRequest and tab creation ordering see this tab immediately.
      externalLinkWatcher.trackCreatedTab(tab);
      activeTabTracker.handleTabCreated(tab);
      containerGrouper.trackTabCreated(tab);
      const wasReady = settingsLatch.isReady();
      await settingsLatch.ensure();
      let currentTab = tab;
      if (
        !wasReady &&
        typeof browserApi.tabs?.get === "function" &&
        classifyTabUrl(getEffectiveTabUrl(tab)) === "pending"
      ) {
        try {
          currentTab = await browserApi.tabs.get(tab.id);
        } catch {
          return;
        }
      }
      await tabWatcher.handleTabCreated(currentTab);
      if (tabWatcher.isTabIgnored(currentTab.id)) {
        activeTabTracker.clearCapturedSource(currentTab.id);
      }
      if (settingsState.isGroupByContainerEnabled()) {
        await containerGrouper.handleTabCreated(currentTab);
      }
    });

    listeners.addEvent(browserApi.tabs?.onActivated, (activeInfo) => {
      activeTabTracker.handleTabActivated(activeInfo);
    });

    listeners.addEvent(browserApi.tabs?.onUpdated, (tabId, changeInfo, updatedTab) => {
      externalLinkWatcher.handleTabUpdated(tabId, changeInfo, updatedTab);
      activeTabTracker.handleTabUpdated(tabId, changeInfo, updatedTab);
      const redirectPromise = redirectTracker.handleTabUpdated(
        tabId,
        changeInfo,
        updatedTab
      );
      const watcherPromise = tabWatcher.handleTabUpdated(tabId, changeInfo, updatedTab);
      if (settingsState.isGroupByContainerEnabled()) {
        return Promise.all([
          redirectPromise,
          watcherPromise,
          containerGrouper.handleTabUpdated(tabId, changeInfo, updatedTab),
        ]);
      }
      return Promise.all([redirectPromise, watcherPromise]);
    });

    listeners.addEvent(browserApi.tabs?.onRemoved, async (tabId, removeInfo) => {
      externalLinkWatcher.handleTabRemoved(tabId);
      tabWatcher.handleTabRemoved(tabId);
      activeTabTracker.handleTabRemoved(tabId);
      sessionRestoreTracker.handleTabRemoved(tabId);
      await redirectTracker.handleTabRemoved(tabId);
      containerGrouper.forgetTab(tabId);
      if (settingsState.isGroupByContainerEnabled()) {
        await containerGrouper.handleTabRemoved(tabId, removeInfo);
      }
      await closedSessionCleaner.purge();
    });

    listeners.addEvent(browserApi.tabs?.onAttached, async (tabId, attachInfo) => {
      await settingsLatch.ensure();
      await containerGrouper.handleTabAttached(tabId, attachInfo);
    });
    listeners.addEvent(browserApi.tabs?.onDetached, async (tabId, detachInfo) => {
      await settingsLatch.ensure();
      await containerGrouper.handleTabDetached(tabId, detachInfo);
    });
    listeners.addEvent(browserApi.tabGroups?.onRemoved, async (group) => {
      await settingsLatch.ensure();
      await containerGrouper.handleTabGroupRemoved(group);
    });
    listeners.addEvent(browserApi.contextualIdentities?.onUpdated, async () => {
      await settingsLatch.ensure();
      await containerGrouper.handleContainerUpdated();
    });
    listeners.addEvent(
      browserApi.contextualIdentities?.onRemoved,
      async (changeInfo) => {
        await settingsLatch.ensure();
        await containerGrouper.handleContainerRemoved(changeInfo);
      }
    );
    listeners.addEvent(browserApi.windows?.onRemoved, async (windowId) => {
      activeTabTracker.handleWindowRemoved(windowId);
      await containerGrouper.handleWindowRemoved(windowId);
      await closedSessionCleaner.purge();
    });

    attachSessionsListener();

    listeners.addEvent(browserApi.permissions?.onAdded, async (added) => {
      if (added?.permissions?.includes("sessions")) {
        attachSessionsListener();
        await closedSessionCleaner.purge();
        await stampExistingTabs();
      }
      if (
        added?.permissions?.includes("webRequest") ||
        added?.permissions?.includes("webRequestBlocking") ||
        (added?.origins?.length ?? 0) > 0
      ) {
        await settingsLatch.ensure();
        permissionsController.syncWebRequestListener();
        if (settingsState.isExternalLinkModeEnabled()) {
          await stampExistingTabs();
        }
      }
    });

    listeners.addEvent(browserApi.permissions?.onRemoved, async (removed) => {
      const removedPerms = removed?.permissions ?? [];
      const removedOrigins = removed?.origins ?? [];
      if (removedPerms.includes("tabs")) {
        await settingsLatch.ensure();
        await permissionsController.handleTabsPermissionRevoked();
      }
      if (
        removedPerms.includes("tabs") ||
        removedPerms.includes("webRequest") ||
        removedPerms.includes("webRequestBlocking") ||
        removedOrigins.length > 0
      ) {
        await settingsLatch.ensure();
        await permissionsController.verifyExternalLinkPermissions();
      }
    });

    listeners.addEvent(browserApi.storage?.onChanged, async (changes, areaName) => {
      if (areaName !== "local" || !changes) {
        return;
      }
      await settingsLatch.ensure();
      settingsState.handleStorageChanged(changes, areaName);
      const extensionToggled = STORAGE_KEY_EXTENSION_ENABLED in changes;
      const groupSettingToggled = STORAGE_KEY_GROUP_BY_CONTAINER in changes;
      const groupOrderChanged = STORAGE_KEY_CONTAINER_GROUP_ORDER in changes;
      if (extensionToggled) {
        await permissionsController.updateActionBadge();
        await permissionsController.verifyTabsPermission();
      }
      if (extensionToggled || STORAGE_KEY_OPEN_ON_EXTERNAL_LINK in changes) {
        await permissionsController.verifyExternalLinkPermissions();
        if (settingsState.isExternalLinkModeEnabled()) {
          await stampExistingTabs();
          await sessionRestoreTracker.syncRecentlyClosed();
        }
      }
      if (groupSettingToggled) {
        if (settingsState.isGroupByContainerEnabled()) {
          await containerGrouper.organizeAllWindows();
        } else if (changes[STORAGE_KEY_GROUP_BY_CONTAINER]?.newValue === false) {
          await containerGrouper.ungroupAllManagedGroups();
        }
      } else if (
        (extensionToggled || groupOrderChanged) &&
        settingsState.isGroupByContainerEnabled()
      ) {
        await containerGrouper.organizeAllWindows();
      }
    });

    listeners.addEvent(browserApi.runtime?.onMessage, onRuntimeMessage);
    listeners.addEvent(browserApi.runtime?.onInstalled, () => initLatch.ensure());
    listeners.addEvent(browserApi.runtime?.onStartup, () => initLatch.ensure());
  }

  registerListeners();
  void initLatch.ensure();

  return {
    ensureInitialized: () => initLatch.ensure(),
    getNewTabMode: () => settingsState.getNewTabMode(),
    isNewTabModeEnabled: () => settingsState.isNewTabModeEnabled(),
    isExternalLinkModeEnabled: () => settingsState.isExternalLinkModeEnabled(),
    isGroupByContainerEnabled: () => settingsState.isGroupByContainerEnabled(),
    isExtensionEnabled: () => settingsState.isExtensionEnabled(),
    getSettings: () => settingsState.getSettings(),
    destroy() {
      pickerLauncher.destroy();
      tabWatcher.destroy();
      activeTabTracker.destroy();
      externalLinkWatcher.destroy();
      void redirectTracker.destroy();
      closedSessionCleaner.destroy();
      sessionRestoreTracker.destroy();
      containerGrouper.destroy();
      permissionsController.destroy();
      listeners.clear();
      sessionsListenerAttached = false;
    },
  };
}

if (typeof globalThis.browser !== "undefined" && globalThis.browser?.runtime) {
  createBackgroundController(globalThis.browser);
}
