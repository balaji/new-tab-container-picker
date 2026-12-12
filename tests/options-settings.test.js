import assert from "node:assert/strict";
import test from "node:test";
import { createOptionsController } from "../src/options/options.js";
import { createOptionsFakeDom } from "./helpers/fake-dom.js";
import { createMockOptionsBrowser } from "./helpers/mock-ui-browser.js";

test("options page loads shortcut and toggle defaults, stored values, and permission fallback", async () => {
  const domA = createOptionsFakeDom();
  const mockA = createMockOptionsBrowser();
  const ctrlA = await createOptionsController({
    browserApi: mockA.browserApi,
    doc: domA.doc,
    win: domA.win,
    isMac: true,
  });

  assert.equal(domA.newTabModeSelect.value, "default");
  assert.equal(domA.openOnExternalLinkInput.checked, false);
  assert.equal(domA.autoOpenInput.checked, false);
  assert.equal(domA.shortcutInput.disabled, false);
  assert.equal(domA.shortcutInput.value, "Command+Shift+U");
  assert.deepEqual(ctrlA.getState(), {
    newTabMode: "default",
    openOnExternalLink: false,
    focusExistingTabOnExternalLink: false,
    autoOpenSingleMatch: false,
    extensionEnabled: true,
    groupTabsByContainer: false,
    containerGroupOrder: "container-order",
    containerShortcuts: {},
    shortcut: "Ctrl+Shift+U",
  });
  ctrlA.destroy();

  // Stored legacy openOnNewTab=true migrates to newTabMode="picker" and keeps shortcut enabled
  const domB = createOptionsFakeDom();
  const mockB = createMockOptionsBrowser(
    {
      openOnNewTab: true,
      openOnExternalLink: true,
      autoOpenSingleMatch: true,
    },
    { shortcut: "Ctrl+Shift+Y", hasOptionalPerms: true }
  );
  const ctrlB = await createOptionsController({
    browserApi: mockB.browserApi,
    doc: domB.doc,
    win: domB.win,
    isMac: false,
  });

  assert.equal(domB.newTabModeSelect.value, "picker");
  assert.equal(domB.openOnExternalLinkInput.checked, true);
  assert.equal(domB.autoOpenInput.checked, true);
  assert.equal(domB.shortcutInput.disabled, false);
  assert.equal(domB.resetBtn.disabled, false);
  assert.equal(domB.clearBtn.disabled, false);
  assert.equal(domB.shortcutInput.value, "Ctrl+Shift+Y");
  ctrlB.destroy();

  // Stored newTabMode="picker" and openOnExternalLink=true without optional permissions fall back to defaults
  const domC = createOptionsFakeDom();
  const mockC = createMockOptionsBrowser(
    { newTabMode: "picker", openOnExternalLink: true },
    { hasOptionalPerms: false }
  );
  const ctrlC = await createOptionsController({
    browserApi: mockC.browserApi,
    doc: domC.doc,
    win: domC.win,
    isMac: false,
  });
  assert.equal(domC.newTabModeSelect.value, "default");
  assert.equal(domC.openOnExternalLinkInput.checked, false);
  assert.equal(mockC.localStore.newTabMode, "default");
  assert.equal(mockC.localStore.openOnExternalLink, false);
  ctrlC.destroy();

  // Stored newTabMode="inherit-current" requires only "tabs" (not "sessions")
  const domD = createOptionsFakeDom();
  const mockD = createMockOptionsBrowser(
    { newTabMode: "inherit-current" },
    { grantedPermissions: ["tabs"] }
  );
  const ctrlD = await createOptionsController({
    browserApi: mockD.browserApi,
    doc: domD.doc,
    win: domD.win,
  });
  assert.equal(domD.newTabModeSelect.value, "inherit-current");
  assert.equal(ctrlD.getState().newTabMode, "inherit-current");
  ctrlD.destroy();
});

test("openOnExternalLink toggle requests webRequest and origin permissions synchronously and handles denial", async () => {
  const denyDom = createOptionsFakeDom();
  const denyMock = createMockOptionsBrowser({}, { grantPermission: false });
  const denyCtrl = await createOptionsController({
    browserApi: denyMock.browserApi,
    doc: denyDom.doc,
    win: denyDom.win,
  });

  await denyDom.openOnExternalLinkInput.toggle(true);
  assert.deepEqual(denyMock.permissionRequestCalls, [
    {
      permissions: ["tabs", "sessions", "webRequest", "webRequestBlocking"],
      origins: ["http://*/*", "https://*/*"],
    },
  ]);
  assert.equal(denyDom.openOnExternalLinkInput.checked, false);
  assert.equal(denyCtrl.getState().openOnExternalLink, false);
  assert.equal(denyMock.localStore.openOnExternalLink, undefined);
  assert.equal(
    denyDom.statusEl.textContent,
    "Permission is required to intercept external links"
  );
  assert.match(denyDom.statusEl.className, /save-status--error/);
  denyCtrl.destroy();

  const dom = createOptionsFakeDom();
  const mock = createMockOptionsBrowser();
  const ctrl = await createOptionsController({
    browserApi: mock.browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  await dom.openOnExternalLinkInput.toggle(true);
  assert.equal(mock.callOrder[0][0], "permissions.request");
  assert.equal(dom.openOnExternalLinkInput.checked, true);
  assert.equal(mock.localStore.openOnExternalLink, true);
  assert.equal(dom.statusEl.textContent, "Saved");

  await dom.openOnExternalLinkInput.toggle(false);
  assert.equal(dom.openOnExternalLinkInput.checked, false);
  assert.equal(mock.localStore.openOnExternalLink, false);
  assert.equal(mock.permissionRequestCalls.length, 1);
  // Revokes all external-link optional permissions when newTabMode is "default"
  assert.deepEqual(mock.permissionRemoveCalls, [
    {
      permissions: ["tabs", "sessions", "webRequest", "webRequestBlocking"],
      origins: ["http://*/*", "https://*/*"],
    },
  ]);
  ctrl.destroy();

  // When newTabMode is "picker", disabling openOnExternalLink revokes only webRequest + origins and keeps tabs/sessions
  const keepDom = createOptionsFakeDom();
  const keepMock = createMockOptionsBrowser({
    newTabMode: "picker",
    openOnExternalLink: true,
  });
  const keepCtrl = await createOptionsController({
    browserApi: keepMock.browserApi,
    doc: keepDom.doc,
    win: keepDom.win,
  });

  await keepDom.openOnExternalLinkInput.toggle(false);
  assert.equal(keepDom.openOnExternalLinkInput.checked, false);
  assert.equal(keepMock.localStore.openOnExternalLink, false);
  assert.deepEqual(keepMock.permissionRemoveCalls, [
    {
      permissions: ["webRequest", "webRequestBlocking"],
      origins: ["http://*/*", "https://*/*"],
    },
  ]);
  keepCtrl.destroy();

  // When newTabMode is "inherit-current", disabling openOnExternalLink revokes sessions + webRequest + origins and keeps tabs
  const inheritDom = createOptionsFakeDom();
  const inheritMock = createMockOptionsBrowser({
    newTabMode: "inherit-current",
    openOnExternalLink: true,
  });
  const inheritCtrl = await createOptionsController({
    browserApi: inheritMock.browserApi,
    doc: inheritDom.doc,
    win: inheritDom.win,
  });

  await inheritDom.openOnExternalLinkInput.toggle(false);
  assert.deepEqual(inheritMock.permissionRemoveCalls, [
    {
      permissions: ["sessions", "webRequest", "webRequestBlocking"],
      origins: ["http://*/*", "https://*/*"],
    },
  ]);
  inheritCtrl.destroy();
});

test("newTabMode dropdown requests least-privilege permissions synchronously, handles denial, and coexists with shortcut", async () => {
  const denyDom = createOptionsFakeDom();
  const denyMock = createMockOptionsBrowser({}, { grantPermission: false });
  const denyCtrl = await createOptionsController({
    browserApi: denyMock.browserApi,
    doc: denyDom.doc,
    win: denyDom.win,
    isMac: true,
  });

  denyDom.newTabModeSelect.value = "picker";
  await denyDom.newTabModeSelect.dispatch("change");
  assert.deepEqual(denyMock.permissionRequestCalls, [
    { permissions: ["tabs", "sessions"] },
  ]);
  assert.equal(denyDom.newTabModeSelect.value, "default");
  assert.equal(denyCtrl.getState().newTabMode, "default");
  assert.equal(denyMock.localStore.newTabMode, undefined);
  assert.equal(
    denyDom.statusEl.textContent,
    "Permission is required to customize new tabs"
  );
  assert.match(denyDom.statusEl.className, /save-status--error/);

  denyDom.newTabModeSelect.value = "inherit-current";
  await denyDom.newTabModeSelect.dispatch("change");
  assert.deepEqual(denyMock.permissionRequestCalls[1], { permissions: ["tabs"] });
  assert.equal(denyDom.newTabModeSelect.value, "default");
  denyCtrl.destroy();

  const dom = createOptionsFakeDom();
  const mock = createMockOptionsBrowser({}, { shortcut: "Ctrl+Shift+Y" });
  const controller = await createOptionsController({
    browserApi: mock.browserApi,
    doc: dom.doc,
    win: dom.win,
    isMac: true,
  });

  dom.newTabModeSelect.value = "inherit-current";
  await dom.newTabModeSelect.dispatch("change");
  assert.equal(mock.callOrder[0][0], "permissions.request");
  assert.deepEqual(mock.permissionRequestCalls[0], { permissions: ["tabs"] });
  assert.equal(dom.newTabModeSelect.value, "inherit-current");
  assert.equal(mock.localStore.newTabMode, "inherit-current");
  assert.equal(dom.statusEl.textContent, "Saved");

  dom.newTabModeSelect.value = "picker";
  await dom.newTabModeSelect.dispatch("change");
  assert.deepEqual(mock.permissionRequestCalls[1], {
    permissions: ["tabs", "sessions"],
  });
  assert.equal(dom.newTabModeSelect.value, "picker");
  assert.equal(mock.localStore.newTabMode, "picker");
  // Shortcut remains enabled and completely untouched
  assert.equal(mock.updateCalls.length, 0);
  assert.equal(dom.shortcutInput.disabled, false);
  assert.equal(dom.shortcutInput.value, "Command+Shift+Y");

  dom.newTabModeSelect.value = "default";
  await dom.newTabModeSelect.dispatch("change");
  assert.equal(dom.newTabModeSelect.value, "default");
  assert.equal(mock.localStore.newTabMode, "default");
  assert.equal(mock.permissionRequestCalls.length, 2);
  assert.equal(dom.statusEl.textContent, "Saved");

  controller.destroy();
});

test("toggling autoOpenSingleMatch persists and external storage.onChanged updates controls", async () => {
  const dom = createOptionsFakeDom();
  const mock = createMockOptionsBrowser();
  const controller = await createOptionsController({
    browserApi: mock.browserApi,
    doc: dom.doc,
    win: dom.win,
    statusDurationMs: 25,
  });

  await dom.autoOpenInput.toggle(true);
  assert.equal(mock.localStore.autoOpenSingleMatch, true);
  assert.equal(controller.getState().autoOpenSingleMatch, true);
  assert.equal(dom.statusEl.textContent, "Saved");

  await new Promise((r) => setTimeout(r, 40));
  assert.equal(dom.statusEl.textContent, "");

  mock.emitExternalChange(
    {
      newTabMode: { oldValue: "default", newValue: "inherit-current" },
      autoOpenSingleMatch: { oldValue: true, newValue: false },
    },
    "local"
  );
  assert.equal(dom.newTabModeSelect.value, "inherit-current");
  assert.equal(dom.autoOpenInput.checked, false);

  mock.emitExternalChange(
    { autoOpenSingleMatch: { oldValue: false, newValue: true } },
    "session"
  );
  assert.equal(dom.autoOpenInput.checked, false);
  controller.destroy();

  const failDom = createOptionsFakeDom();
  const failMock = createMockOptionsBrowser(
    { autoOpenSingleMatch: false },
    { failWrite: true }
  );
  const failCtrl = await createOptionsController({
    browserApi: failMock.browserApi,
    doc: failDom.doc,
    win: failDom.win,
  });

  await failDom.autoOpenInput.toggle(true);
  assert.equal(failDom.autoOpenInput.checked, false);
  assert.equal(failDom.statusEl.textContent, "Could not save setting");
  assert.match(failDom.statusEl.className, /save-status--error/);
  failCtrl.destroy();
});

test("toggling groupTabsByContainer enables/disables containerGroupOrder dropdown, persists changes, and handles failures", async () => {
  const dom = createOptionsFakeDom();
  const mock = createMockOptionsBrowser();
  const controller = await createOptionsController({
    browserApi: mock.browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  assert.equal(dom.groupByContainerInput.checked, false);
  assert.equal(dom.containerGroupOrderSelect.value, "container-order");
  assert.equal(dom.containerGroupOrderSelect.disabled, true);
  assert.equal(
    dom.containerGroupOrderRow.classList.contains("setting-row--disabled"),
    true
  );

  await dom.groupByContainerInput.toggle(true);
  assert.equal(mock.localStore.groupTabsByContainer, true);
  assert.equal(controller.getState().groupTabsByContainer, true);
  assert.equal(dom.containerGroupOrderSelect.disabled, false);
  assert.equal(
    dom.containerGroupOrderRow.classList.contains("setting-row--disabled"),
    false
  );
  assert.equal(dom.statusEl.textContent, "Saved");

  dom.containerGroupOrderSelect.value = "oldest-tab";
  await dom.containerGroupOrderSelect.dispatch("change");
  assert.equal(mock.localStore.containerGroupOrder, "oldest-tab");
  assert.equal(controller.getState().containerGroupOrder, "oldest-tab");
  assert.equal(dom.statusEl.textContent, "Saved");

  mock.emitExternalChange(
    {
      groupTabsByContainer: { oldValue: true, newValue: false },
      containerGroupOrder: { oldValue: "oldest-tab", newValue: "container-order" },
    },
    "local"
  );
  assert.equal(dom.groupByContainerInput.checked, false);
  assert.equal(dom.containerGroupOrderSelect.disabled, true);
  assert.equal(dom.containerGroupOrderSelect.value, "container-order");
  assert.equal(controller.getState().groupTabsByContainer, false);
  assert.equal(controller.getState().containerGroupOrder, "container-order");

  controller.destroy();

  // Write failure reverts dropdown value
  const failDom = createOptionsFakeDom();
  const failMock = createMockOptionsBrowser(
    { groupTabsByContainer: true, containerGroupOrder: "container-order" },
    { failWrite: true }
  );
  const failCtrl = await createOptionsController({
    browserApi: failMock.browserApi,
    doc: failDom.doc,
    win: failDom.win,
  });
  failDom.containerGroupOrderSelect.value = "oldest-tab";
  await failDom.containerGroupOrderSelect.dispatch("change");
  assert.equal(failDom.containerGroupOrderSelect.value, "container-order");
  assert.equal(failDom.statusEl.textContent, "Could not save setting");
  assert.match(failDom.statusEl.className, /save-status--error/);
  failCtrl.destroy();
});
