import assert from "node:assert/strict";
import test from "node:test";
import { createPickerController } from "../src/picker/picker.js";
import { createPickerFakeDom } from "./helpers/fake-dom.js";
import { createTestPickerApi, SAMPLE_IDENTITIES } from "./helpers/mock-ui-browser.js";

function findHandle(row) {
  return (
    row.children.find(
      (c) => typeof c !== "string" && c.className === "container-drag-handle"
    ) ?? null
  );
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

test("right-side grab handles appear only on non-default rows when unfiltered, >=2 containers, and move API exists", async (t) => {
  const { doc, win, searchInput, listEl } = createPickerFakeDom();
  const { browserApi } = createTestPickerApi();
  const ctrl = await createPickerController({ browserApi, doc, win });
  t.after(() => ctrl.destroy());

  assert.equal(listEl.children.length, 4);
  for (let i = 0; i < 3; i += 1) {
    const row = listEl.children[i];
    const handle = findHandle(row);
    assert.ok(handle, `Expected grab handle on non-default row ${i}`);
    assert.equal(row.children.at(-1), handle);
  }
  assert.equal(findHandle(listEl.children[3]), null);

  // Filtering hides handles; clearing restores them
  searchInput.value = "p";
  searchInput.dispatchEvent({ type: "input" });
  for (const row of listEl.children) {
    assert.equal(findHandle(row), null);
  }

  searchInput.value = "";
  searchInput.dispatchEvent({ type: "input" });
  assert.ok(findHandle(listEl.children[0]));
  assert.equal(findHandle(listEl.children[3]), null);
  ctrl.destroy();

  // Only 1 non-default container -> no handles
  const oneDom = createPickerFakeDom();
  const oneApi = createTestPickerApi({ identities: [SAMPLE_IDENTITIES[0]] });
  const oneCtrl = await createPickerController({
    browserApi: oneApi.browserApi,
    doc: oneDom.doc,
    win: oneDom.win,
  });
  t.after(() => oneCtrl.destroy());
  for (const row of oneDom.listEl.children) {
    assert.equal(findHandle(row), null);
  }
  oneCtrl.destroy();

  // contextualIdentities.move absent -> no handles
  const noMoveDom = createPickerFakeDom();
  const noMoveApi = createTestPickerApi({ supportMove: false });
  const noMoveCtrl = await createPickerController({
    browserApi: noMoveApi.browserApi,
    doc: noMoveDom.doc,
    win: noMoveDom.win,
  });
  t.after(() => noMoveCtrl.destroy());
  for (const row of noMoveDom.listEl.children) {
    assert.equal(findHandle(row), null);
  }
  noMoveCtrl.destroy();
});

test("pointer drag reorders downward, upward, clamps above Default, sets/clears drop marker, and ignores secondary pointers", async (t) => {
  const { doc, win, listEl, announcerEl } = createPickerFakeDom();
  const { browserApi, createdTabs, moveCalls, getIdentities } = createTestPickerApi();
  const sentMessages = [];
  browserApi.runtime.sendMessage = async (msg) => {
    sentMessages.push(msg);
    return { ok: true };
  };

  const ctrl = await createPickerController({ browserApi, doc, win });
  t.after(() => ctrl.destroy());

  // Clicking the handle without moving does not open a tab or move containers
  const firstHandle = findHandle(listEl.children[0]);
  await firstHandle.dispatch("pointerdown", {
    button: 0,
    pointerId: 1,
    clientY: 21,
  });
  assert.equal(doc.documentElement.classList.contains("is-dragging-container"), true);
  assert.equal(listEl.children[0].classList.contains("container-item--dragging"), true);

  // Secondary pointer is ignored during active drag
  doc.dispatchEvent({ type: "pointermove", pointerId: 99, clientY: 160 });
  assert.equal(listEl.getAttribute("data-drop"), null);

  doc.dispatchEvent({ type: "pointerup", pointerId: 1, clientY: 21 });
  await flushMicrotasks();
  assert.equal(moveCalls.length, 0);
  assert.equal(createdTabs.length, 0);

  // Wait past click suppression window and verify dragging Personal (0) past Default clamps to index 2
  await new Promise((resolve) => setTimeout(resolve, 120));
  const handle0 = findHandle(listEl.children[0]);
  await handle0.dispatch("pointerdown", { button: 0, pointerId: 2, clientY: 21 });
  doc.dispatchEvent({ type: "pointermove", pointerId: 2, clientY: 240 });
  assert.equal(listEl.getAttribute("data-drop"), "vertical");
  assert.ok(listEl.style.getPropertyValue("--drop-y"));

  doc.dispatchEvent({ type: "pointerup", pointerId: 2, clientY: 240 });
  await flushMicrotasks();

  assert.equal(doc.documentElement.classList.contains("is-dragging-container"), false);
  assert.equal(listEl.getAttribute("data-drop"), null);
  assert.equal(listEl.style.getPropertyValue("--drop-y"), "");
  assert.deepEqual(
    listEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-2",
      "firefox-container-3",
      "firefox-container-1",
      "firefox-default",
    ]
  );
  assert.deepEqual(moveCalls, [{ cookieStoreIds: "firefox-container-1", position: 2 }]);
  assert.deepEqual(
    getIdentities().map((c) => c.cookieStoreId),
    ["firefox-container-2", "firefox-container-3", "firefox-container-1"]
  );
  assert.equal(announcerEl.textContent, "Moved Personal to position 3 of 3");
  // Reordering never auto-regroups open windows
  assert.deepEqual(sentMessages, []);

  // Post-drag click suppression prevents accidental tab open immediately after pointerup
  await listEl.children[2].dispatch("click", { target: listEl.children[2] });
  assert.equal(createdTabs.length, 0);

  // Dragging Work (now index 1) upward to index 0
  const handleWork = findHandle(listEl.children[1]);
  await handleWork.dispatch("pointerdown", { button: 0, pointerId: 3, clientY: 68 });
  doc.dispatchEvent({ type: "pointermove", pointerId: 3, clientY: 5 });
  doc.dispatchEvent({ type: "pointerup", pointerId: 3, clientY: 5 });
  await flushMicrotasks();

  assert.deepEqual(
    listEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-3",
      "firefox-container-2",
      "firefox-container-1",
      "firefox-default",
    ]
  );
  assert.deepEqual(moveCalls[1], {
    cookieStoreIds: "firefox-container-3",
    position: 0,
  });

  ctrl.destroy();
});

test("Escape cancels an active drag without reordering or closing the picker", async (t) => {
  const { doc, win, listEl, announcerEl } = createPickerFakeDom();
  const { browserApi, moveCalls } = createTestPickerApi();
  const ctrl = await createPickerController({ browserApi, doc, win });
  t.after(() => ctrl.destroy());

  const handle = findHandle(listEl.children[0]);
  await handle.dispatch("pointerdown", { button: 0, pointerId: 4, clientY: 21 });
  doc.dispatchEvent({ type: "pointermove", pointerId: 4, clientY: 120 });
  assert.equal(listEl.getAttribute("data-drop"), "vertical");

  const prevented = doc.dispatchKeyDown("Escape");
  assert.equal(prevented, true);
  assert.equal(win.closed, false);
  assert.equal(moveCalls.length, 0);
  assert.equal(listEl.getAttribute("data-drop"), null);
  assert.equal(listEl.children[0].style.getPropertyValue("translate"), "");
  assert.equal(announcerEl.textContent, "Reordering Personal canceled");

  // Second Escape with no active drag closes popup normally
  doc.dispatchKeyDown("Escape");
  await flushMicrotasks();
  assert.equal(win.closed, true);

  ctrl.destroy();
});

test("Alt+ArrowUp and Alt+ArrowDown reorder containers via keyboard and respect boundaries, Default, and filters", async (t) => {
  const { doc, win, searchInput, listEl, announcerEl } = createPickerFakeDom();
  const { browserApi, moveCalls } = createTestPickerApi();
  const ctrl = await createPickerController({ browserApi, doc, win });
  t.after(() => ctrl.destroy());

  // Boundary no-op at index 0 with Alt+ArrowUp
  assert.equal(doc.dispatchKeyDown("ArrowUp", { altKey: true }), false);
  assert.equal(moveCalls.length, 0);

  // Move Personal from 0 -> 1
  assert.equal(doc.dispatchKeyDown("ArrowDown", { altKey: true }), true);
  await flushMicrotasks();
  assert.equal(ctrl.getState().activeIndex, 1);
  assert.deepEqual(
    listEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-2",
      "firefox-container-1",
      "firefox-container-3",
      "firefox-default",
    ]
  );
  assert.deepEqual(moveCalls[0], {
    cookieStoreIds: "firefox-container-1",
    position: 1,
  });
  assert.equal(announcerEl.textContent, "Moved Personal to position 2 of 3");

  // Move Personal 1 -> 2, then Alt+ArrowDown again is a boundary no-op (does not cross Default)
  assert.equal(doc.dispatchKeyDown("ArrowDown", { altKey: true }), true);
  await flushMicrotasks();
  assert.equal(ctrl.getState().activeIndex, 2);
  assert.equal(doc.dispatchKeyDown("ArrowDown", { altKey: true }), false);

  // Highlighting Default and pressing Alt+ArrowUp is a no-op
  doc.dispatchKeyDown("ArrowDown");
  assert.equal(ctrl.getState().activeIndex, 3);
  assert.equal(doc.dispatchKeyDown("ArrowUp", { altKey: true }), false);

  // Filtering disables keyboard reordering
  searchInput.value = "pl";
  searchInput.dispatchEvent({ type: "input" });
  assert.equal(doc.dispatchKeyDown("ArrowDown", { altKey: true }), false);

  ctrl.destroy();
});

test("failed contextualIdentities.move rolls back order, shows error, and keeps picker usable", async (t) => {
  const { doc, win, listEl, errorEl } = createPickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi({ failMove: true });
  const ctrl = await createPickerController({ browserApi, doc, win });
  t.after(() => ctrl.destroy());

  doc.dispatchKeyDown("ArrowDown", { altKey: true });
  await flushMicrotasks(10);

  assert.deepEqual(
    listEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-1",
      "firefox-container-2",
      "firefox-container-3",
      "firefox-default",
    ]
  );
  assert.equal(errorEl.hidden, false);
  assert.match(errorEl.textContent, /Couldn.t save the new container order/);

  // Picker remains usable and clears error on pick
  doc.dispatchKeyDown("Enter");
  await flushMicrotasks();
  assert.equal(errorEl.hidden, true);
  assert.deepEqual(createdTabs, [
    { cookieStoreId: "firefox-container-1", active: true },
  ]);

  ctrl.destroy();
});

test("preview mode supports reordering without contextualIdentities API", async (t) => {
  const { doc, win, listEl } = createPickerFakeDom("?preview=1");
  const ctrl = await createPickerController({ browserApi: {}, doc, win });
  t.after(() => ctrl.destroy());

  assert.equal(listEl.children.length, 5);
  assert.ok(findHandle(listEl.children[0]));
  assert.equal(findHandle(listEl.children[4]), null);

  assert.equal(doc.dispatchKeyDown("ArrowDown", { altKey: true }), true);
  await flushMicrotasks();
  assert.deepEqual(
    listEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-2",
      "firefox-container-1",
      "firefox-container-3",
      "firefox-container-4",
      "firefox-default",
    ]
  );

  ctrl.destroy();
});
