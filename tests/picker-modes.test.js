import assert from "node:assert/strict";
import test from "node:test";
import { createPickerController, UNAVAILABLE_MESSAGES } from "../src/picker/picker.js";
import { createPickerFakeDom } from "./helpers/fake-dom.js";
import { createTestPickerApi } from "./helpers/mock-ui-browser.js";

test("settings button opens options page, closes popup, and keeps keyboard accessibility", async () => {
  const domA = createPickerFakeDom();
  const apiA = createTestPickerApi();
  const ctrlA = await createPickerController({
    browserApi: apiA.browserApi,
    doc: domA.doc,
    win: domA.win,
  });

  domA.settingsBtn.focus();
  assert.equal(domA.doc.dispatchKeyDown("Enter"), false);
  assert.equal(domA.doc.dispatchKeyDown(" "), false);
  assert.equal(apiA.getOpenOptionsCalls(), 0);

  domA.settingsBtn.dispatchEvent({ type: "click" });
  await Promise.resolve();
  assert.equal(apiA.getOpenOptionsCalls(), 1);
  assert.equal(domA.win.closed, true);
  ctrlA.destroy();

  const domB = createPickerFakeDom();
  const apiB = createTestPickerApi();
  const ctrlB = await createPickerController({
    browserApi: apiB.browserApi,
    doc: domB.doc,
    win: domB.win,
  });

  domB.settingsBtn.focus();
  domB.doc.dispatchKeyDown("ArrowDown");
  assert.equal(domB.doc.activeElement, domB.searchInput);

  domB.settingsBtn.focus();
  domB.doc.dispatchKeyDown("Escape");
  await Promise.resolve();
  assert.equal(domB.win.closed, true);
  ctrlB.destroy();
});

test("unavailable states (private window and disabled containers) display notice and keep Escape and Settings working", async () => {
  const privDom = createPickerFakeDom();
  const privApi = createTestPickerApi({ incognito: true });
  const privCtrl = await createPickerController({
    browserApi: privApi.browserApi,
    doc: privDom.doc,
    win: privDom.win,
  });

  assert.equal(privDom.win.closed, false);
  assert.equal(privDom.searchInput.disabled, true);
  assert.equal(privDom.emptyStateEl.hidden, false);
  assert.equal(privDom.manageBtn.hidden, true);
  assert.equal(privDom.pickerHeader.hidden, true);
  assert.equal(
    privDom.emptyStateEl.textContent,
    UNAVAILABLE_MESSAGES["private-window"]
  );
  assert.equal(privCtrl.getState().unavailableReason, "private-window");
  assert.equal(privCtrl.getState().activeIndex, -1);

  privDom.doc.dispatchKeyDown("Escape");
  await Promise.resolve();
  assert.equal(privDom.win.closed, true);
  privCtrl.destroy();

  const disDom = createPickerFakeDom();
  const disApi = createTestPickerApi({ containersMode: "throw" });
  const disCtrl = await createPickerController({
    browserApi: disApi.browserApi,
    doc: disDom.doc,
    win: disDom.win,
  });

  assert.equal(disDom.win.closed, false);
  assert.equal(disDom.searchInput.disabled, true);
  assert.equal(disDom.emptyStateEl.hidden, false);
  assert.equal(disDom.manageBtn.hidden, true);
  assert.equal(disDom.pickerHeader.hidden, true);
  assert.equal(
    disDom.emptyStateEl.textContent,
    UNAVAILABLE_MESSAGES["containers-disabled"]
  );
  assert.equal(disCtrl.getState().unavailableReason, "containers-disabled");

  disDom.settingsBtn.dispatchEvent({ type: "click" });
  await Promise.resolve();
  assert.equal(disApi.getOpenOptionsCalls(), 1);
  assert.equal(disDom.win.closed, true);
  disCtrl.destroy();
});

test("picker in-tab mode (?mode=tab) sets data-mode=tab, replaces current tab on pick/Escape, and closes tab on Settings", async () => {
  const flushMicrotasks = async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  };

  const createdA = [];
  const removedA = [];
  const domA = createPickerFakeDom("?mode=tab");
  const apiA = createTestPickerApi();
  apiA.browserApi.tabs = {
    async getCurrent() {
      return { id: 42, windowId: 10, index: 2 };
    },
    async create(props) {
      createdA.push(props);
      return { id: 43, ...props };
    },
    async remove(id) {
      removedA.push(id);
    },
  };

  const ctrlA = await createPickerController({
    browserApi: apiA.browserApi,
    doc: domA.doc,
    win: domA.win,
  });
  assert.equal(domA.doc.documentElement.getAttribute("data-mode"), "tab");
  domA.doc.dispatchKeyDown("Enter");
  await flushMicrotasks();
  assert.deepEqual(createdA, [
    {
      windowId: 10,
      index: 2,
      cookieStoreId: "firefox-container-1",
      active: true,
    },
  ]);
  assert.deepEqual(removedA, [42]);
  assert.equal(domA.win.closed, false);
  ctrlA.destroy();

  // Escape in in-tab mode opens Default tab with openerTabId and removes picker tab
  const createdB = [];
  const removedB = [];
  const domB = createPickerFakeDom("?mode=tab");
  const apiB = createTestPickerApi();
  apiB.browserApi.tabs = {
    async getCurrent() {
      return { id: 50, windowId: 10, index: 1 };
    },
    async create(props) {
      createdB.push(props);
      return { id: 51, ...props };
    },
    async remove(id) {
      removedB.push(id);
    },
  };

  const ctrlB = await createPickerController({
    browserApi: apiB.browserApi,
    doc: domB.doc,
    win: domB.win,
  });
  domB.doc.dispatchKeyDown("Escape");
  await flushMicrotasks();
  assert.deepEqual(createdB, [
    {
      windowId: 10,
      index: 1,
      cookieStoreId: "firefox-default",
      active: true,
      openerTabId: 50,
    },
  ]);
  assert.deepEqual(removedB, [50]);
  ctrlB.destroy();

  // Clicking Settings in in-tab mode opens options page and removes picker tab
  const removedC = [];
  const domC = createPickerFakeDom("?mode=tab");
  const apiC = createTestPickerApi();
  apiC.browserApi.tabs.getCurrent = async () => ({ id: 60, windowId: 10, index: 0 });
  apiC.browserApi.tabs.remove = async (id) => {
    removedC.push(id);
  };

  const ctrlC = await createPickerController({
    browserApi: apiC.browserApi,
    doc: domC.doc,
    win: domC.win,
  });
  domC.settingsBtn.dispatchEvent({ type: "click" });
  await flushMicrotasks();
  assert.equal(apiC.getOpenOptionsCalls(), 1);
  assert.deepEqual(removedC, [60]);
  ctrlC.destroy();

  // In-tab mode with target URL displays banner, updates title, and opens URL in chosen container
  const targetUrl = "https://docs.example.com/guide?ref=slack";
  const createdD = [];
  const removedD = [];
  const domD = createPickerFakeDom(`?mode=tab&url=${encodeURIComponent(targetUrl)}`);
  const apiD = createTestPickerApi();
  apiD.browserApi.tabs = {
    async getCurrent() {
      return { id: 70, windowId: 10, index: 3 };
    },
    async create(props) {
      createdD.push(props);
      return { id: 71, ...props };
    },
    async remove(id) {
      removedD.push(id);
    },
  };

  const ctrlD = await createPickerController({
    browserApi: apiD.browserApi,
    doc: domD.doc,
    win: domD.win,
  });
  const banner = domD.doc.getElementById("target-url-banner");
  const bannerText = domD.doc.getElementById("target-url-text");
  assert.equal(banner.hidden, false);
  assert.equal(banner.getAttribute("title"), targetUrl);
  assert.equal(bannerText.textContent, targetUrl);
  assert.equal(domD.doc.title, "Open docs.example.com in Container");

  domD.doc.dispatchKeyDown("Enter");
  await flushMicrotasks();
  assert.deepEqual(createdD, [
    {
      windowId: 10,
      index: 3,
      url: targetUrl,
      cookieStoreId: "firefox-container-1",
      active: true,
    },
  ]);
  assert.deepEqual(removedD, [70]);
  ctrlD.destroy();
});

test("picker shows a visible error and stays usable when opening the tab fails", async () => {
  const flushMicrotasks = async () => {
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }
  };

  const target = "https://example.com/external";
  const dom = createPickerFakeDom(`?mode=tab&url=${encodeURIComponent(target)}`);
  const api = createTestPickerApi();
  const created = [];
  const removed = [];
  let failNext = true;
  api.browserApi.runtime.sendMessage = async () => ({ ok: true });
  api.browserApi.tabs = {
    async getCurrent() {
      return { id: 50, windowId: 10, index: 1 };
    },
    async create(props) {
      if (failNext) {
        failNext = false;
        throw new Error("container removed");
      }
      created.push(props);
      return { id: 51, ...props };
    },
    async remove(id) {
      removed.push(id);
    },
  };

  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  dom.doc.dispatchKeyDown("Enter");
  await flushMicrotasks();
  assert.deepEqual(removed, []);
  assert.equal(dom.errorEl.hidden, false);
  assert.match(dom.errorEl.textContent, /Couldn.t open the tab/);

  // Retrying clears the error and completes normally
  dom.doc.dispatchKeyDown("Enter");
  await flushMicrotasks();
  assert.equal(dom.errorEl.hidden, true);
  assert.equal(created.length, 1);
  assert.equal(created[0].url, target);
  assert.deepEqual(removed, [50]);

  ctrl.destroy();
});

test("unique shortcut characters render only when autoOpenSingleMatch is enabled and unfiltered", async () => {
  const { doc, win, searchInput, listEl } = createPickerFakeDom();
  const identities = [
    { cookieStoreId: "c1", name: "WORK", colorCode: "#37adff" },
    { cookieStoreId: "c2", name: "Social", colorCode: "#ff613d" },
    { cookieStoreId: "c3", name: "Hobby", colorCode: "#00c79a" },
    { cookieStoreId: "c4", name: "Doomscroll", colorCode: "#8f8f9d" },
  ];

  const getShortcutKbd = (row) =>
    row.children.find(
      (c) =>
        typeof c !== "string" &&
        c.tagName === "kbd" &&
        c.className === "container-shortcut-key"
    ) ?? null;

  // Disabled: no key badges rendered
  const offApi = createTestPickerApi({ identities, autoOpenSingleMatch: false });
  const offDom = createPickerFakeDom();
  const offCtrl = await createPickerController({
    browserApi: offApi.browserApi,
    doc: offDom.doc,
    win: offDom.win,
  });
  for (const row of offDom.listEl.children) {
    assert.equal(row.children[1].children.length, 0);
    assert.equal(getShortcutKbd(row), null);
  }
  offCtrl.destroy();

  // Enabled: lowercase key badges rendered initially, hidden while typing, restored on clear, and typing unique char opens tab
  const onApi = createTestPickerApi({ identities, autoOpenSingleMatch: true });
  const onCtrl = await createPickerController({
    browserApi: onApi.browserApi,
    doc,
    win,
  });

  const expectedKeys = ["w", "i", "h", "m", "e"];
  expectedKeys.forEach((key, idx) => {
    const row = listEl.children[idx];
    const kbd = getShortcutKbd(row);
    assert.ok(kbd, `Expected <kbd> badge on row ${idx}`);
    assert.equal(kbd.textContent, key);
    assert.equal(kbd.getAttribute("aria-hidden"), "true");
    assert.equal(row.children[1].children.length, 0);
  });

  assert.equal(listEl.children[1].children[1].textContent, "Social");
  const defaultRow = listEl.children[4];
  assert.equal(defaultRow.children[1].textContent, "Default");
  assert.equal(defaultRow.children[2].tagName, "kbd");
  assert.equal(defaultRow.children.at(-1).className, "container-badge");

  // Typing a non-unique query hides key badges
  searchInput.value = "o";
  searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();
  assert.equal(onApi.createdTabs.length, 0);
  assert.ok(listEl.children.length > 1);
  for (const row of listEl.children) {
    assert.equal(getShortcutKbd(row), null);
  }

  // Clearing the query restores key badges
  searchInput.value = "";
  searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();
  assert.equal(getShortcutKbd(listEl.children[1])?.textContent, "i");

  // Typing a shortcut key immediately opens that container
  searchInput.value = "i";
  searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();
  assert.deepEqual(onApi.createdTabs, [{ cookieStoreId: "c2", active: true }]);
  assert.equal(win.closed, true);

  onCtrl.destroy();
});

test("storage.onChanged for autoOpenSingleMatch toggles shortcut key badges live without auto-opening", async () => {
  const { doc, win, listEl } = createPickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi({
    autoOpenSingleMatch: false,
  });
  const storageListeners = [];
  browserApi.storage.onChanged = {
    addListener: (fn) => storageListeners.push(fn),
    removeListener: (fn) => storageListeners.splice(storageListeners.indexOf(fn), 1),
  };

  const ctrl = await createPickerController({ browserApi, doc, win });
  const hasAnyShortcutBadge = () =>
    listEl.children.some((row) =>
      row.children.some(
        (c) =>
          typeof c !== "string" &&
          c.tagName === "kbd" &&
          c.className === "container-shortcut-key"
      )
    );

  assert.equal(hasAnyShortcutBadge(), false);

  storageListeners[0](
    { autoOpenSingleMatch: { oldValue: false, newValue: true } },
    "local"
  );
  assert.equal(hasAnyShortcutBadge(), true);
  assert.equal(createdTabs.length, 0);

  storageListeners[0](
    { autoOpenSingleMatch: { oldValue: true, newValue: false } },
    "local"
  );
  assert.equal(hasAnyShortcutBadge(), false);

  ctrl.destroy();
});

test("regroup button visibility tracks groupTabsByContainer + extensionEnabled and triggers regroup message", async () => {
  const { doc, win, pickerHeader, manageBtn, regroupBtn, toggleBtn } =
    createPickerFakeDom();
  const { browserApi } = createTestPickerApi();
  const store = { extensionEnabled: true, groupTabsByContainer: false };
  const sentMessages = [];
  const storageListeners = [];

  browserApi.storage.local.get = async () => ({ ...store });
  browserApi.storage.local.set = async (obj) => {
    Object.assign(store, obj);
  };
  browserApi.storage.onChanged = {
    addListener: (fn) => storageListeners.push(fn),
    removeListener: (fn) => storageListeners.splice(storageListeners.indexOf(fn), 1),
  };
  browserApi.windows.getCurrent = async () => ({ id: 42, incognito: false });
  browserApi.runtime.sendMessage = async (msg) => {
    sentMessages.push(msg);
    return { ok: true };
  };

  const ctrl = await createPickerController({ browserApi, doc, win });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(manageBtn.hidden, false);
  assert.equal(pickerHeader.hidden, false);
  assert.equal(regroupBtn.hidden, true);

  // Enabling groupTabsByContainer reveals Regroup
  storageListeners[0](
    { groupTabsByContainer: { oldValue: false, newValue: true } },
    "local"
  );
  assert.equal(regroupBtn.hidden, false);

  // Pausing Advanced features hides Regroup; resuming shows it again
  toggleBtn.dispatchEvent({ type: "click" });
  await Promise.resolve();
  assert.equal(regroupBtn.hidden, true);

  toggleBtn.dispatchEvent({ type: "click" });
  await Promise.resolve();
  assert.equal(regroupBtn.hidden, false);

  // Clicking Regroup sends message and closes popup
  regroupBtn.dispatchEvent({ type: "click" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(sentMessages, [{ type: "regroup-current-window", windowId: 42 }]);
  assert.equal(win.closed, true);

  ctrl.destroy();
});
