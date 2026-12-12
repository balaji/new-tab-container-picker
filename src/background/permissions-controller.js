import {
  EXTERNAL_LINK_OPTIONAL_ORIGINS,
  EXTERNAL_LINK_PERMISSION_QUERY,
  hasPermissions,
} from "../lib/permissions.js";
import {
  NEW_TAB_MODE_DEFAULT,
  STORAGE_KEY_NEW_TAB_MODE,
  STORAGE_KEY_OPEN_ON_EXTERNAL_LINK,
  saveSettings,
} from "../lib/settings.js";

const EXTERNAL_LINK_REQUEST_FILTER = Object.freeze({
  urls: [...EXTERNAL_LINK_OPTIONAL_ORIGINS],
  types: ["main_frame"],
});

/**
 * Manage optional permission verification/revocation, blocking webRequest listener
 * attachment, and the toolbar icon "OFF" badge.
 * @param {{
 *   browserApi: object,
 *   settingsState: {
 *     isExtensionEnabled: () => boolean,
 *     isNewTabModeEnabled: () => boolean,
 *     isExternalLinkModeEnabled: () => boolean,
 *     handleStorageChanged: (changes: Record<string, { newValue?: unknown }>, areaName: string) => void,
 *   },
 *   externalLinkWatcher: { clearAll: () => void },
 *   onBeforeRequest: (details: object) => Promise<object>,
 *   onBeforeRedirect?: (details: object) => void,
 *   debugLog?: (event: string, data?: Record<string, unknown>) => void,
 * }} deps
 */
export function createPermissionsController({
  browserApi,
  settingsState,
  externalLinkWatcher,
  onBeforeRequest,
  onBeforeRedirect,
  debugLog = () => {},
}) {
  let webRequestListenerAttached = false;
  let webRequestRedirectListenerAttached = false;

  async function revokeFeatureSetting(storageKey, value = false) {
    try {
      await saveSettings(browserApi.storage?.local, {
        [storageKey]: value,
      });
    } catch {
      // Continue updating runtime state even if storage write fails
    }

    settingsState.handleStorageChanged({ [storageKey]: { newValue: value } }, "local");
  }

  async function handleTabsPermissionRevoked() {
    if (!settingsState.isNewTabModeEnabled()) {
      return;
    }
    await revokeFeatureSetting(STORAGE_KEY_NEW_TAB_MODE, NEW_TAB_MODE_DEFAULT);
  }

  async function handleExternalLinkPermissionRevoked() {
    if (!settingsState.isExternalLinkModeEnabled()) {
      syncWebRequestListener();
      return;
    }
    await revokeFeatureSetting(STORAGE_KEY_OPEN_ON_EXTERNAL_LINK);
    syncWebRequestListener();
  }

  function attachWebRequestListener() {
    const onBeforeRequestApi = browserApi.webRequest?.onBeforeRequest;
    if (
      webRequestListenerAttached ||
      typeof onBeforeRequestApi?.addListener !== "function"
    ) {
      return false;
    }
    try {
      onBeforeRequestApi.addListener(onBeforeRequest, EXTERNAL_LINK_REQUEST_FILTER, [
        "blocking",
      ]);
      webRequestListenerAttached = true;
      debugLog("webRequest:attached");
    } catch (error) {
      webRequestListenerAttached = false;
      debugLog("webRequest:attach-failed", { error: error?.message });
      return false;
    }

    const onBeforeRedirectApi = browserApi.webRequest?.onBeforeRedirect;
    if (
      !webRequestRedirectListenerAttached &&
      typeof onBeforeRedirect === "function" &&
      typeof onBeforeRedirectApi?.addListener === "function"
    ) {
      try {
        onBeforeRedirectApi.addListener(onBeforeRedirect, EXTERNAL_LINK_REQUEST_FILTER);
        webRequestRedirectListenerAttached = true;
      } catch {
        webRequestRedirectListenerAttached = false;
      }
    }
    return true;
  }

  function detachWebRequestListener() {
    externalLinkWatcher.clearAll();
    if (webRequestListenerAttached) {
      browserApi.webRequest?.onBeforeRequest?.removeListener?.(onBeforeRequest);
      webRequestListenerAttached = false;
      debugLog("webRequest:detached");
    }
    if (webRequestRedirectListenerAttached) {
      browserApi.webRequest?.onBeforeRedirect?.removeListener?.(onBeforeRedirect);
      webRequestRedirectListenerAttached = false;
    }
  }

  function syncWebRequestListener() {
    if (settingsState.isExternalLinkModeEnabled()) {
      attachWebRequestListener();
    } else {
      detachWebRequestListener();
    }
  }

  async function verifyTabsPermission() {
    if (!settingsState.isNewTabModeEnabled()) {
      return;
    }
    const hasTabs = await hasPermissions(
      browserApi.permissions,
      { permissions: ["tabs"] },
      { fallback: true }
    );
    if (!hasTabs) {
      await handleTabsPermissionRevoked();
    }
  }

  async function verifyExternalLinkPermissions() {
    if (!settingsState.isExternalLinkModeEnabled()) {
      syncWebRequestListener();
      return;
    }
    const hasPerms = await hasPermissions(
      browserApi.permissions,
      EXTERNAL_LINK_PERMISSION_QUERY,
      { fallback: true }
    );
    if (!hasPerms) {
      await handleExternalLinkPermissionRevoked();
      return;
    }
    syncWebRequestListener();
  }

  /**
   * Reflect the global on/off switch on the toolbar icon with an "OFF" badge.
   */
  async function updateActionBadge() {
    const action = browserApi.action;
    if (typeof action?.setBadgeText !== "function") {
      return;
    }
    const enabled = settingsState.isExtensionEnabled();
    try {
      if (!enabled && typeof action.setBadgeBackgroundColor === "function") {
        await action.setBadgeBackgroundColor({ color: "#5b5b66" });
      }
      if (!enabled && typeof action.setBadgeTextColor === "function") {
        await action.setBadgeTextColor({ color: "#ffffff" });
      }
      await action.setBadgeText({ text: enabled ? "" : "OFF" });
    } catch {
      // Badge updates are cosmetic; ignore failures
    }
  }

  function destroy() {
    if (webRequestListenerAttached) {
      browserApi.webRequest?.onBeforeRequest?.removeListener?.(onBeforeRequest);
      webRequestListenerAttached = false;
    }
  }

  return {
    attachWebRequestListener,
    syncWebRequestListener,
    handleTabsPermissionRevoked,
    verifyTabsPermission,
    verifyExternalLinkPermissions,
    updateActionBadge,
    destroy,
  };
}
