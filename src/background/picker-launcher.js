import { DEFAULT_COOKIE_STORE_ID, getAvailableContainers } from "../lib/containers.js";
import {
  classifyTabUrl,
  getEffectiveTabUrl,
  shouldTriggerForWindow,
} from "../lib/tab-detection.js";
import { buildPickerTabUrl } from "./browser-actions.js";

/**
 * Launch in-tab container pickers for new tabs and intercepted external links,
 * auto-inherit containers on new tabs, and restore cancelled external navigations if picker launch fails.
 * @param {{
 *   browserApi: object,
 *   settingsState: {
 *     isNewTabModeEnabled: () => boolean,
 *     isNewTabPickerModeEnabled: () => boolean,
 *     isNewTabInheritModeEnabled: () => boolean,
 *     isExternalLinkModeEnabled: () => boolean,
 *     isFocusExistingTabEnabled?: () => boolean,
 *   },
 *   tabWatcher: { ignoreTab: (tabId: number) => void },
 *   activeTabTracker?: { resolveSourceCookieStoreId: (tab: object, parentWindow: object) => Promise<string | null> },
 *   externalLinkWatcher: { allowNextNavigation: (url: string, cookieStoreId?: string) => void },
 *   closedSessionCleaner: { expectReplacedTab: (details: { windowId?: number, url: string, cookieStoreId?: string }) => void },
 *   existingTabMatcher?: { findMatchingTab: (details: { excludeTabId: number, targetUrl: string, sourceWindowId?: number }) => Promise<object | null>, focusMatchedTab: (details: { matchedTab: object, isDirectMatch: boolean, incomingUrl: string }) => Promise<void> },
 *   debugLog?: (event: string, data?: Record<string, unknown>) => void,
 * }} deps
 */
export function createPickerLauncher({
  browserApi,
  settingsState,
  tabWatcher,
  activeTabTracker,
  externalLinkWatcher,
  closedSessionCleaner,
  existingTabMatcher,
  debugLog = () => {},
}) {
  const scheduledTimers = new Set();

  async function validateWindowAndContainers({
    windowId,
    populate = false,
    requireMultipleTabs = false,
    isModeEnabled,
  }) {
    let parentWindow;
    try {
      parentWindow = await browserApi.windows.get(
        windowId,
        populate ? { populate: true } : undefined
      );
    } catch (error) {
      return { ok: false, reason: "windows-get-failed", error };
    }

    const windowEligible = requireMultipleTabs
      ? shouldTriggerForWindow(parentWindow) && parentWindow?.incognito !== true
      : Boolean(
          parentWindow &&
            parentWindow.type === "normal" &&
            parentWindow.incognito !== true
        );

    if (!isModeEnabled() || !windowEligible) {
      return { ok: false, reason: "window-ineligible", parentWindow };
    }

    const { enabled: containersEnabled, containers } = await getAvailableContainers(
      browserApi.contextualIdentities
    );
    if (!isModeEnabled() || !containersEnabled) {
      return {
        ok: false,
        reason: containersEnabled ? "disabled" : "containers-disabled",
      };
    }

    return { ok: true, parentWindow, containers };
  }

  async function verifyFreshNewTab(tab) {
    let targetIndex = tab.index;
    if (typeof browserApi.tabs?.get === "function") {
      try {
        const freshTab = await browserApi.tabs.get(tab.id);
        if (!freshTab || classifyTabUrl(getEffectiveTabUrl(freshTab)) !== "newtab") {
          return { ok: false, targetIndex };
        }
        if (typeof freshTab.index === "number") {
          targetIndex = freshTab.index;
        }
      } catch {
        return { ok: false, targetIndex };
      }
    }
    return { ok: true, targetIndex };
  }

  /**
   * Replace an eligible new tab with the in-tab container picker at the same index.
   * @param {object} tab
   */
  async function openInTabPicker(tab) {
    const check = await validateWindowAndContainers({
      windowId: tab.windowId,
      populate: true,
      requireMultipleTabs: true,
      isModeEnabled: () => settingsState.isNewTabPickerModeEnabled(),
    });
    if (!check.ok) {
      return;
    }

    const fresh = await verifyFreshNewTab(tab);
    if (!fresh.ok) {
      return;
    }

    const url = buildPickerTabUrl(browserApi.runtime);
    let pickerTab;
    try {
      pickerTab = await browserApi.tabs.create({
        windowId: tab.windowId,
        index: fresh.targetIndex,
        url,
        active: true,
      });
    } catch {
      return;
    }

    if (typeof pickerTab?.id === "number") {
      tabWatcher.ignoreTab(pickerTab.id);
    }

    try {
      await browserApi.tabs.remove(tab.id);
    } catch {
      // Placeholder tab already closed
    }
  }

  /**
   * Replace an eligible new tab with a native new tab in the previously active tab's container.
   * Leaves Default new tabs untouched.
   * @param {object} tab
   */
  async function openInheritedContainerTab(tab) {
    const check = await validateWindowAndContainers({
      windowId: tab.windowId,
      populate: true,
      requireMultipleTabs: true,
      isModeEnabled: () => settingsState.isNewTabInheritModeEnabled(),
    });
    if (!check.ok) {
      return;
    }

    const sourceCookieStoreId = await activeTabTracker?.resolveSourceCookieStoreId(
      tab,
      check.parentWindow
    );
    if (!sourceCookieStoreId || sourceCookieStoreId === DEFAULT_COOKIE_STORE_ID) {
      return;
    }

    const hasContainer = check.containers.some(
      (c) => !c.isDefault && c.cookieStoreId === sourceCookieStoreId
    );
    if (!hasContainer) {
      return;
    }

    const fresh = await verifyFreshNewTab(tab);
    if (!fresh.ok || !settingsState.isNewTabInheritModeEnabled()) {
      return;
    }

    let inheritedTab;
    try {
      inheritedTab = await browserApi.tabs.create({
        windowId: tab.windowId,
        index: fresh.targetIndex,
        cookieStoreId: sourceCookieStoreId,
        active: true,
      });
    } catch {
      return;
    }

    if (typeof inheritedTab?.id === "number") {
      tabWatcher.ignoreTab(inheritedTab.id);
    }

    try {
      await browserApi.tabs.remove(tab.id);
    } catch {
      // Placeholder tab already closed
    }
  }

  async function handleNewTab(tab) {
    if (settingsState.isNewTabPickerModeEnabled()) {
      return openInTabPicker(tab);
    }
    if (settingsState.isNewTabInheritModeEnabled()) {
      return openInheritedContainerTab(tab);
    }
  }

  /**
   * The original external-link request was already cancelled; if the picker could
   * not be shown, load the link in its original tab so it is never silently lost.
   * @param {number} tabId
   * @param {string} url
   * @param {string | undefined} cookieStoreId
   */
  async function restoreCancelledNavigation(tabId, url, cookieStoreId) {
    if (typeof browserApi.tabs?.update !== "function") {
      return;
    }
    externalLinkWatcher.allowNextNavigation(url, cookieStoreId);
    try {
      await browserApi.tabs.update(tabId, { url });
      debugLog("picker:restored", { tabId, url });
    } catch (error) {
      debugLog("picker:restore-failed", {
        tabId,
        url,
        error: error?.message,
      });
    }
  }

  async function executeExternalLinkLaunch({
    tabId,
    url,
    pickerUrl,
    isDefaultContainer,
    tabWindowId,
    tabIndex,
    tabActive,
    cookieStoreId,
  }) {
    const mode = isDefaultContainer ? "update" : "replace";
    try {
      if (isDefaultContainer) {
        if (typeof browserApi.tabs?.update !== "function") {
          throw new Error("tabs.update unavailable");
        }
        await browserApi.tabs.update(tabId, { url: pickerUrl });
        return;
      }

      // When Firefox inherited an active tab's container for the external link,
      // open the picker in the Default container at the same position and close
      // the cancelled container placeholder tab.
      const pickerTab = await browserApi.tabs.create({
        windowId: tabWindowId,
        index: tabIndex,
        url: pickerUrl,
        active: tabActive,
      });
      if (typeof pickerTab?.id === "number") {
        tabWatcher.ignoreTab(pickerTab.id);
      }
      closedSessionCleaner.expectReplacedTab({
        windowId: tabWindowId,
        url,
        cookieStoreId,
      });
      try {
        await browserApi.tabs.remove(tabId);
      } catch {
        // Placeholder tab already closed
      }
    } catch (error) {
      debugLog("picker:error", {
        tabId,
        mode,
        error: error?.message,
      });
      await restoreCancelledNavigation(tabId, url, cookieStoreId);
    }
  }

  async function executeFocusExistingTab({
    tabId,
    url,
    tabWindowId,
    cookieStoreId,
    match,
  }) {
    try {
      await existingTabMatcher.focusMatchedTab({
        matchedTab: match.tab,
        isDirectMatch: match.isDirectMatch,
        incomingUrl: url,
      });
      closedSessionCleaner.expectReplacedTab({
        windowId: tabWindowId,
        url,
        cookieStoreId,
      });
      try {
        await browserApi.tabs.remove(tabId);
      } catch {
        // Placeholder tab already closed
      }
      debugLog("picker:focused-existing-tab", {
        placeholderTabId: tabId,
        matchedTabId: match.tab.id,
        isDirectMatch: match.isDirectMatch,
        url,
      });
    } catch (error) {
      debugLog("picker:focus-existing-error", {
        tabId,
        matchedTabId: match.tab?.id,
        error: error?.message,
      });
      await restoreCancelledNavigation(tabId, url, cookieStoreId);
    }
  }

  function scheduleLaunch(fn) {
    const timerId = setTimeout(() => {
      scheduledTimers.delete(timerId);
      void fn();
    }, 0);
    scheduledTimers.add(timerId);
  }

  /**
   * Hand off an intercepted external link tab to the container picker.
   * @param {{ tabId: number, url: string }} details
   * @returns {Promise<boolean>}
   */
  async function openExternalLinkPicker({ tabId, url }) {
    if (!settingsState.isExternalLinkModeEnabled()) {
      debugLog("picker:skip", { tabId, url, reason: "disabled" });
      return false;
    }

    let tab;
    try {
      tab = await browserApi.tabs.get(tabId);
    } catch (error) {
      debugLog("picker:skip", {
        tabId,
        url,
        reason: "tabs-get-failed",
        error: error?.message,
      });
      return false;
    }

    if (
      !tab ||
      tab.incognito === true ||
      tab.pinned === true ||
      tab.openerTabId !== undefined
    ) {
      const reason = !tab
        ? "no-tab"
        : tab.incognito === true
          ? "incognito"
          : tab.pinned === true
            ? "pinned"
            : "openerTabId";
      debugLog("picker:skip", {
        tabId,
        url,
        reason,
        openerTabId: tab?.openerTabId,
      });
      return false;
    }

    const check = await validateWindowAndContainers({
      windowId: tab.windowId,
      isModeEnabled: () => settingsState.isExternalLinkModeEnabled(),
    });
    if (!check.ok) {
      debugLog("picker:skip", {
        tabId,
        url,
        reason:
          check.reason === "windows-get-failed" ? "windows-get-failed" : check.reason,
        error: check.error?.message,
        windowType: check.parentWindow?.type,
        windowIncognito: check.parentWindow?.incognito,
      });
      return false;
    }

    if (settingsState.isFocusExistingTabEnabled?.() && existingTabMatcher) {
      const match = await existingTabMatcher.findMatchingTab({
        excludeTabId: tabId,
        targetUrl: url,
        sourceWindowId: tab.windowId,
      });
      if (match) {
        tabWatcher.ignoreTab(tabId);
        scheduleLaunch(() =>
          executeFocusExistingTab({
            tabId,
            url,
            tabWindowId: tab.windowId,
            cookieStoreId: tab.cookieStoreId,
            match,
          })
        );
        return true;
      }
    }

    const pickerUrl = buildPickerTabUrl(browserApi.runtime, url);
    tabWatcher.ignoreTab(tabId);
    const isDefaultContainer =
      !tab.cookieStoreId || tab.cookieStoreId === DEFAULT_COOKIE_STORE_ID;

    debugLog("picker:open", {
      tabId,
      mode: isDefaultContainer ? "update" : "replace",
      url,
      cookieStoreId: tab.cookieStoreId,
    });

    const launchArgs = {
      tabId,
      url,
      pickerUrl,
      isDefaultContainer,
      tabWindowId: tab.windowId,
      tabIndex: tab.index,
      tabActive: tab.active !== false,
      cookieStoreId: tab.cookieStoreId,
    };

    scheduleLaunch(() => executeExternalLinkLaunch(launchArgs));

    return true;
  }

  function destroy() {
    for (const timerId of scheduledTimers) {
      clearTimeout(timerId);
    }
    scheduledTimers.clear();
  }

  return {
    handleNewTab,
    openInTabPicker,
    openInheritedContainerTab,
    openExternalLinkPicker,
    destroy,
  };
}
