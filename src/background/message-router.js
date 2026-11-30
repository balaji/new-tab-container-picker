/**
 * Route `runtime.onMessage` requests from the picker popup/in-tab UI to background handlers.
 * @param {{
 *   browserApi: object,
 *   settingsState: { isGroupByContainerEnabled: () => boolean },
 *   ensureSettingsReady: () => Promise<void>,
 *   tabWatcher: { expectOwnNewTab: () => void },
 *   externalLinkWatcher: { allowNextNavigation: (url: string, cookieStoreId?: string) => void },
 *   containerGrouper: { organizeWindow: (windowId: number) => Promise<void>, organizeAllWindows: () => Promise<void> },
 * }} deps
 * @returns {(message: any) => Promise<object> | undefined}
 */
export function createMessageRouter({
  browserApi,
  settingsState,
  ensureSettingsReady,
  tabWatcher,
  externalLinkWatcher,
  containerGrouper,
}) {
  async function handleRegroupWindow(message) {
    await ensureSettingsReady();
    if (!settingsState.isGroupByContainerEnabled()) {
      return { ok: false };
    }
    let targetWindowId = message.windowId;
    if (
      typeof targetWindowId !== "number" &&
      typeof browserApi.windows?.getLastFocused === "function"
    ) {
      try {
        const win = await browserApi.windows.getLastFocused();
        targetWindowId = win?.id;
      } catch {
        // Ignore getLastFocused failures
      }
    }
    if (typeof targetWindowId === "number") {
      await containerGrouper.organizeWindow(targetWindowId);
    } else {
      await containerGrouper.organizeAllWindows();
    }
    return { ok: true };
  }

  return function onRuntimeMessage(message) {
    if (message?.type === "allow-external-url") {
      externalLinkWatcher.allowNextNavigation(
        message.url,
        message.cookieStoreId
      );
      return Promise.resolve({ ok: true });
    }
    if (message?.type === "expect-own-new-tab") {
      tabWatcher.expectOwnNewTab();
      return Promise.resolve({ ok: true });
    }
    if (message?.type === "regroup-current-window") {
      return handleRegroupWindow(message);
    }
    return undefined;
  };
}
