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

  assert.equal(domA.openOnNewTabInput.checked, false);
  assert.equal(domA.openOnExternalLinkInput.checked, false);
  assert.equal(domA.autoOpenInput.checked, false);
  assert.equal(domA.shortcutInput.disabled, false);
  assert.equal(domA.shortcutInput.value, "Command+Shift+U");
  assert.deepEqual(ctrlA.getState(), {
    openOnNewTab: false,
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

  // Stored toggles with permissions keep shortcut controls enabled alongside toggles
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

  assert.equal(domB.openOnNewTabInput.checked, true);
  assert.equal(domB.openOnExternalLinkInput.checked, true);
  assert.equal(domB.autoOpenInput.checked, true);
  assert.equal(domB.shortcutInput.disabled, false);
  assert.equal(domB.resetBtn.disabled, false);
  assert.equal(domB.clearBtn.disabled, false);
  assert.equal(domB.shortcutInput.value, "Ctrl+Shift+Y");
  ctrlB.destroy();

  // Stored openOnNewTab=true and openOnExternalLink=true without optional permissions fall back to false
  const domC = createOptionsFakeDom();
  const mockC = createMockOptionsBrowser(
    { openOnNewTab: true, openOnExternalLink: true },
    { hasOptionalPerms: false }
  );
  const ctrlC = await createOptionsController({
    browserApi: mockC.browserApi,
    doc: domC.doc,
    win: domC.win,
    isMac: false,
  });
  assert.equal(domC.openOnNewTabInput.checked, false);
  assert.equal(domC.openOnExternalLinkInput.checked, false);
  assert.equal(mockC.localStore.openOnNewTab, false);
  assert.equal(mockC.localStore.openOnExternalLink, false);
  ctrlC.destroy();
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
  // Revokes all external-link optional permissions when openOnNewTab is off
  assert.deepEqual(mock.permissionRemoveCalls, [
    {
      permissions: ["tabs", "sessions", "webRequest", "webRequestBlocking"],
      origins: ["http://*/*", "https://*/*"],
    },
  ]);
  ctrl.destroy();

  // When openOnNewTab is enabled, disabling openOnExternalLink revokes only webRequest + origins and keeps tabs/sessions
  const keepDom = createOptionsFakeDom();
  const keepMock = createMockOptionsBrowser({
    openOnNewTab: true,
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
});

test("openOnNewTab toggle requests optional permissions synchronously, handles denial, and coexists with shortcut", async () => {
  const denyDom = createOptionsFakeDom();
  const denyMock = createMockOptionsBrowser({}, { grantPermission: false });
  const denyCtrl = await createOptionsController({
    browserApi: denyMock.browserApi,
    doc: denyDom.doc,
    win: denyDom.win,
    isMac: true,
  });

  await denyDom.openOnNewTabInput.toggle(true);
  assert.deepEqual(denyMock.permissionRequestCalls, [
    { permissions: ["tabs", "sessions"] },
  ]);
  assert.equal(denyDom.openOnNewTabInput.checked, false);
  assert.equal(denyCtrl.getState().openOnNewTab, false);
  assert.equal(denyMock.localStore.openOnNewTab, undefined);
  assert.equal(
    denyDom.statusEl.textContent,
    "Permission is required to open on new tabs"
  );
  assert.match(denyDom.statusEl.className, /save-status--error/);
  denyCtrl.destroy();

  const dom = createOptionsFakeDom();
  const mock = createMockOptionsBrowser({}, { shortcut: "Ctrl+Shift+Y" });
  const controller = await createOptionsController({
    browserApi: mock.browserApi,
    doc: dom.doc,
    win: dom.win,
    isMac: true,
  });

  await dom.openOnNewTabInput.toggle(true);
  assert.equal(mock.callOrder[0][0], "permissions.request");
  assert.equal(dom.openOnNewTabInput.checked, true);
  assert.equal(mock.localStore.openOnNewTab, true);
  // Shortcut remains enabled and completely untouched
  assert.equal(mock.updateCalls.length, 0);
  assert.equal(dom.shortcutInput.disabled, false);
  assert.equal(dom.shortcutInput.value, "Command+Shift+Y");
  assert.equal(dom.statusEl.textContent, "Saved");

  await dom.openOnNewTabInput.toggle(false);
  assert.equal(dom.openOnNewTabInput.checked, false);
  assert.equal(mock.localStore.openOnNewTab, false);
  assert.equal(mock.permissionRequestCalls.length, 1);
  assert.equal(dom.statusEl.textContent, "Saved");

  controller.destroy();
});

test("toggling autoOpenSingleMatch persists and external storage.onChanged updates both toggles", async () => {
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
      openOnNewTab: { oldValue: false, newValue: true },
      autoOpenSingleMatch: { oldValue: true, newValue: false },
    },
    "local"
  );
  assert.equal(dom.openOnNewTabInput.checked, true);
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
