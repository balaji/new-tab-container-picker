import assert from "node:assert/strict";
import test from "node:test";
import { createPickerController } from "../src/picker/picker.js";
import { createPickerFakeDom } from "./helpers/fake-dom.js";
import { createTestPickerApi, SAMPLE_IDENTITIES } from "./helpers/mock-ui-browser.js";

test("picker highlights first container initially, puts Default last, navigates, filters, and opens tab on Enter", async () => {
  const { doc, win, searchInput, listEl, emptyStateEl } = createPickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi({
    identities: [SAMPLE_IDENTITIES[0], SAMPLE_IDENTITIES[2]],
  });

  const controller = await createPickerController({
    browserApi,
    doc,
    win,
  });

  assert.equal(doc.documentElement.getAttribute("data-mode"), null);
  assert.equal(searchInput.focused, true);
  assert.equal(listEl.children.length, 3);
  assert.equal(listEl.children[0].classList.contains("container-item--colored"), true);
  assert.equal(
    listEl.children[0].style.getPropertyValue("--container-color"),
    "#37adff"
  );
  assert.equal(listEl.children[0].getAttribute("aria-selected"), "true");
  assert.equal(listEl.children[2].classList.contains("container-item--default"), true);

  doc.dispatchKeyDown("ArrowDown");
  assert.equal(controller.getState().activeIndex, 1);
  assert.equal(listEl.children[1].getAttribute("aria-selected"), "true");

  doc.dispatchKeyDown("ArrowUp");
  doc.dispatchKeyDown("ArrowUp");
  assert.equal(controller.getState().activeIndex, 2);
  assert.equal(listEl.children[2].getAttribute("aria-selected"), "true");

  searchInput.value = "per";
  searchInput.dispatchEvent({ type: "input" });
  assert.equal(listEl.children.length, 1);
  assert.equal(controller.getState().activeIndex, 0);
  assert.equal(emptyStateEl.hidden, true);

  searchInput.value = "nope";
  searchInput.dispatchEvent({ type: "input" });
  assert.equal(listEl.children.length, 0);
  assert.equal(emptyStateEl.hidden, false);

  searchInput.value = "";
  searchInput.dispatchEvent({ type: "input" });
  doc.dispatchKeyDown("ArrowDown");
  doc.dispatchKeyDown("Enter");
  await Promise.resolve();

  assert.deepEqual(createdTabs, [
    { cookieStoreId: "firefox-container-3", active: true },
  ]);
  assert.equal(win.closed, true);

  controller.destroy();
});

test("on/off switch reflects stored state, persists toggles, and ignores Enter for container picking", async () => {
  const { doc, win, toggleBtn } = createPickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi();
  const store = { extensionEnabled: false };
  const writes = [];
  const storageListeners = [];
  browserApi.storage.local.get = async () => ({ ...store });
  browserApi.storage.local.set = async (obj) => {
    writes.push(obj);
    Object.assign(store, obj);
  };
  browserApi.storage.onChanged = {
    addListener: (fn) => storageListeners.push(fn),
    removeListener: (fn) => storageListeners.splice(storageListeners.indexOf(fn), 1),
  };

  const controller = await createPickerController({ browserApi, doc, win });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(controller.getState().extensionEnabled, false);
  assert.equal(toggleBtn.getAttribute("aria-checked"), "false");
  assert.equal(
    toggleBtn.getAttribute("title"),
    "Resume advanced features (new tabs, external links & container groups)"
  );

  toggleBtn.dispatchEvent({ type: "click" });
  await Promise.resolve();
  assert.deepEqual(writes, [{ extensionEnabled: true }]);
  assert.equal(toggleBtn.getAttribute("aria-checked"), "true");
  assert.equal(
    toggleBtn.getAttribute("title"),
    "Pause advanced features (new tabs, external links & container groups)"
  );

  toggleBtn.focus();
  doc.dispatchKeyDown("Enter");
  await Promise.resolve();
  assert.equal(createdTabs.length, 0);

  storageListeners[0]({ extensionEnabled: { newValue: false } }, "local");
  assert.equal(toggleBtn.getAttribute("aria-checked"), "false");
  assert.equal(
    toggleBtn.getAttribute("title"),
    "Resume advanced features (new tabs, external links & container groups)"
  );

  controller.destroy();
  assert.equal(storageListeners.length, 0);
});

test("picker closes on Escape without creating a tab and opens Default tab on click", async () => {
  const domA = createPickerFakeDom();
  const apiA = createTestPickerApi({
    identities: [SAMPLE_IDENTITIES[0]],
  });

  const controllerA = await createPickerController({
    browserApi: apiA.browserApi,
    doc: domA.doc,
    win: domA.win,
  });
  domA.doc.dispatchKeyDown("Escape");
  await Promise.resolve();
  assert.deepEqual(apiA.createdTabs, []);
  assert.equal(domA.win.closed, true);
  controllerA.destroy();

  const domB = createPickerFakeDom();
  const apiB = createTestPickerApi({
    identities: [SAMPLE_IDENTITIES[0]],
  });
  const controllerB = await createPickerController({
    browserApi: apiB.browserApi,
    doc: domB.doc,
    win: domB.win,
  });
  domB.listEl.children[1].dispatchEvent({
    type: "click",
    preventDefault() {},
  });
  await Promise.resolve();
  assert.deepEqual(apiB.createdTabs, [
    { cookieStoreId: "firefox-default", active: true },
  ]);
  assert.equal(domB.win.closed, true);
  controllerB.destroy();
});

test("autoOpenSingleMatch disabled does not auto-open when narrowed to 1 match", async () => {
  const { doc, win, searchInput, listEl } = createPickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi({
    autoOpenSingleMatch: false,
  });
  const controller = await createPickerController({ browserApi, doc, win });

  searchInput.value = "wo";
  searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();

  assert.equal(listEl.children.length, 1);
  assert.equal(createdTabs.length, 0);
  assert.equal(win.closed, false);
  controller.destroy();
});

test("autoOpenSingleMatch auto-opens named container or Default when search narrows to 1 result", async () => {
  const dom1 = createPickerFakeDom();
  const api1 = createTestPickerApi({ autoOpenSingleMatch: true });
  const ctrl1 = await createPickerController({
    browserApi: api1.browserApi,
    doc: dom1.doc,
    win: dom1.win,
  });

  dom1.searchInput.value = "p";
  dom1.searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();
  assert.equal(dom1.listEl.children.length, 2);
  assert.equal(api1.createdTabs.length, 0);

  dom1.searchInput.value = "pe";
  dom1.searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();
  assert.deepEqual(api1.createdTabs, [
    { cookieStoreId: "firefox-container-1", active: true },
  ]);
  assert.equal(dom1.win.closed, true);
  ctrl1.destroy();

  const dom2 = createPickerFakeDom();
  const api2 = createTestPickerApi({ autoOpenSingleMatch: true });
  const ctrl2 = await createPickerController({
    browserApi: api2.browserApi,
    doc: dom2.doc,
    win: dom2.win,
  });

  dom2.searchInput.value = "def";
  dom2.searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();
  assert.deepEqual(api2.createdTabs, [
    { cookieStoreId: "firefox-default", active: true },
  ]);
  assert.equal(dom2.win.closed, true);
  ctrl2.destroy();
});

test("autoOpenSingleMatch does not auto-open on initial render, whitespace query, 2+ matches, or 0 matches", async () => {
  const { doc, win, searchInput } = createPickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi({
    autoOpenSingleMatch: true,
  });
  const controller = await createPickerController({ browserApi, doc, win });

  assert.equal(createdTabs.length, 0);

  searchInput.value = "   ";
  searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();
  assert.equal(createdTabs.length, 0);

  searchInput.value = "zzz";
  searchInput.dispatchEvent({ type: "input" });
  await Promise.resolve();
  assert.equal(createdTabs.length, 0);

  controller.destroy();
});

test("autoOpenSingleMatch defers during IME composition and triggers on compositionend", async () => {
  const { doc, win, searchInput } = createPickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi({
    autoOpenSingleMatch: true,
  });
  const controller = await createPickerController({ browserApi, doc, win });

  searchInput.dispatchEvent({ type: "compositionstart" });
  searchInput.value = "wo";
  searchInput.dispatchEvent({ type: "input", isComposing: true });
  await Promise.resolve();
  assert.equal(createdTabs.length, 0);

  searchInput.dispatchEvent({ type: "compositionend" });
  await Promise.resolve();
  assert.deepEqual(createdTabs, [
    { cookieStoreId: "firefox-container-3", active: true },
  ]);
  assert.equal(win.closed, true);

  controller.destroy();
});

test("autoOpenSingleMatch honors typing entered before loadState resolves", async () => {
  const { doc, win, searchInput } = createPickerFakeDom();
  const createdTabs = [];
  let notifyQueryStarted;
  const queryStarted = new Promise((resolve) => {
    notifyQueryStarted = resolve;
  });
  let resolveQuery;
  const browserApi = {
    windows: { getCurrent: async () => ({ incognito: false }) },
    contextualIdentities: {
      query: () => {
        notifyQueryStarted();
        return new Promise((resolve) => {
          resolveQuery = resolve;
        });
      },
    },
    storage: {
      local: { get: async () => ({ autoOpenSingleMatch: true }) },
    },
    tabs: {
      async create(props) {
        createdTabs.push(props);
        return { id: 101, ...props };
      },
    },
  };

  const controllerPromise = createPickerController({ browserApi, doc, win });
  await queryStarted;

  searchInput.value = "work";
  searchInput.dispatchEvent({ type: "input" });
  assert.equal(createdTabs.length, 0);

  resolveQuery(SAMPLE_IDENTITIES);
  const controller = await controllerPromise;
  await Promise.resolve();

  assert.deepEqual(createdTabs, [
    { cookieStoreId: "firefox-container-3", active: true },
  ]);
  assert.equal(win.closed, true);
  controller.destroy();
});
