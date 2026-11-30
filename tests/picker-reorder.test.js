import assert from "node:assert/strict";
import test from "node:test";
import { createPickerController } from "../src/picker/picker.js";
import { createManagePickerFakeDom } from "./helpers/fake-manage-dom.js";
import { createTestPickerApi, SAMPLE_IDENTITIES } from "./helpers/mock-ui-browser.js";

function findHandle(row) {
  return (
    row.children.find(
      (c) => typeof c !== "string" && c.className === "manage-drag-handle"
    ) ?? null
  );
}

function getRowActionButtons(rowEl) {
  const actionsDiv = rowEl.children.find((c) => c.className === "manage-item-actions");
  return actionsDiv?.children ?? [];
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

test("main picker view is read-only: no grab handles, no reorder aria-description, and Alt+Arrows do not reorder", async (t) => {
  const dom = createManagePickerFakeDom();
  const { browserApi, moveCalls } = createTestPickerApi();
  const ctrl = await createPickerController({
    browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  assert.equal(dom.listEl.getAttribute("aria-description"), null);
  assert.equal(dom.listEl.children.length, 4);
  for (const row of dom.listEl.children) {
    assert.equal(
      row.children.some(
        (c) => typeof c !== "string" && c.className?.includes("drag-handle")
      ),
      false
    );
  }

  dom.doc.dispatchKeyDown("ArrowDown", { altKey: true });
  await flushMicrotasks();
  assert.equal(moveCalls.length, 0);
  assert.deepEqual(
    dom.listEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-1",
      "firefox-container-2",
      "firefox-container-3",
      "firefox-default",
    ]
  );

  ctrl.destroy();
});

test("Manage containers shows grab handles only when >=2 custom containers and move API exist, updating on add/delete", async (t) => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({ identities: [SAMPLE_IDENTITIES[0]] });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();
  assert.equal(dom.manageListEl.children.length, 1);
  assert.equal(findHandle(dom.manageListEl.children[0]), null);

  // Adding a second container reveals drag handles on both rows
  await dom.manageAddBtn.dispatch("click");
  dom.manageNameInput.value = "Banking";
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();
  assert.equal(dom.manageListEl.children.length, 2);
  assert.ok(findHandle(dom.manageListEl.children[0]));
  assert.ok(findHandle(dom.manageListEl.children[1]));
  assert.equal(
    findHandle(dom.manageListEl.children[0]).getAttribute("aria-label"),
    "Reorder Personal"
  );

  // Deleting down to 1 container removes the remaining handle
  const [, deleteBtn] = getRowActionButtons(dom.manageListEl.children[1]);
  await deleteBtn.dispatch("click");
  await dom.manageDeleteConfirmBtn.dispatch("click");
  await flushMicrotasks();
  assert.equal(dom.manageListEl.children.length, 1);
  assert.equal(findHandle(dom.manageListEl.children[0]), null);
  ctrl.destroy();

  // contextualIdentities.move absent -> no handles
  const noMoveDom = createManagePickerFakeDom();
  const noMoveApi = createTestPickerApi({ supportMove: false });
  const noMoveCtrl = await createPickerController({
    browserApi: noMoveApi.browserApi,
    doc: noMoveDom.doc,
    win: noMoveDom.win,
  });
  t.after(() => noMoveCtrl.destroy());
  await noMoveDom.manageBtn.dispatch("click");
  await flushMicrotasks();
  for (const row of noMoveDom.manageListEl.children) {
    assert.equal(findHandle(row), null);
  }
  noMoveCtrl.destroy();
});

test("pointer drag in Manage containers reorders downward/upward, updates picker list, ignores secondary pointers, and suppresses post-drag action clicks", async (t) => {
  const dom = createManagePickerFakeDom();
  const { browserApi, moveCalls, getIdentities } = createTestPickerApi();
  const sentMessages = [];
  browserApi.runtime.sendMessage = async (msg) => {
    sentMessages.push(msg);
    return { ok: true };
  };

  const ctrl = await createPickerController({
    browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  // Clicking handle without moving does not reorder
  const firstHandle = findHandle(dom.manageListEl.children[0]);
  const expectedTitle = "Drag to reorder (or Up / Down arrow)";
  assert.equal(firstHandle.getAttribute("title"), expectedTitle);
  await firstHandle.dispatch("pointerdown", {
    button: 0,
    pointerId: 1,
    clientY: 21,
  });
  assert.equal(
    dom.doc.documentElement.classList.contains("is-dragging-container"),
    true
  );
  assert.equal(
    dom.manageListEl.classList.contains("manage-container-list--dragging"),
    true
  );
  assert.equal(
    dom.manageListEl.children[0].classList.contains("manage-item--dragging"),
    true
  );
  assert.equal(firstHandle.getAttribute("title"), null);

  // Secondary pointer is ignored during active drag
  dom.doc.dispatchEvent({ type: "pointermove", pointerId: 99, clientY: 160 });
  for (const row of dom.manageListEl.children) {
    assert.equal(row.style.getPropertyValue("translate"), "");
  }

  dom.doc.dispatchEvent({ type: "pointerup", pointerId: 1, clientY: 21 });
  await flushMicrotasks();
  assert.equal(moveCalls.length, 0);
  assert.equal(
    dom.manageListEl.classList.contains("manage-container-list--dragging"),
    false
  );
  assert.equal(firstHandle.getAttribute("title"), expectedTitle);

  // Wait past click suppression window, then drag Personal (0) down to index 2
  await new Promise((resolve) => setTimeout(resolve, 120));
  const handle0 = findHandle(dom.manageListEl.children[0]);
  await handle0.dispatch("pointerdown", { button: 0, pointerId: 2, clientY: 21 });
  dom.doc.dispatchEvent({ type: "pointermove", pointerId: 2, clientY: 240 });
  assert.equal(
    dom.manageListEl.classList.contains("manage-container-list--dragging"),
    true
  );
  assert.equal(handle0.getAttribute("title"), null);
  assert.equal(
    dom.manageListEl.children[0].style.getPropertyValue("translate"),
    "0px 94px"
  );
  assert.equal(
    dom.manageListEl.children[1].style.getPropertyValue("translate"),
    "0px -47px"
  );
  assert.equal(
    dom.manageListEl.children[2].style.getPropertyValue("translate"),
    "0px -47px"
  );

  dom.doc.dispatchEvent({ type: "pointerup", pointerId: 2, clientY: 240 });
  await flushMicrotasks();

  assert.equal(
    dom.doc.documentElement.classList.contains("is-dragging-container"),
    false
  );
  assert.equal(
    dom.manageListEl.classList.contains("manage-container-list--dragging"),
    false
  );
  assert.equal(handle0.getAttribute("title"), expectedTitle);
  for (const row of dom.manageListEl.children) {
    assert.equal(row.style.getPropertyValue("translate"), "");
  }
  assert.deepEqual(
    dom.manageListEl.children.map((el) => el.dataset.cookieStoreId),
    ["firefox-container-2", "firefox-container-3", "firefox-container-1"]
  );
  assert.deepEqual(
    dom.listEl.children.map((el) => el.dataset.cookieStoreId),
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
  assert.equal(dom.announcerEl.textContent, "Moved Personal to position 3 of 3");
  assert.deepEqual(sentMessages, []);

  // Post-drag click suppression prevents accidental Edit click immediately after pointerup
  const [editBtnAfterDrop] = getRowActionButtons(dom.manageListEl.children[2]);
  await editBtnAfterDrop.dispatch("click");
  assert.equal(dom.manageForm.hidden, true);

  // Dragging Work (index 1) upward to index 0
  const handleWork = findHandle(dom.manageListEl.children[1]);
  await handleWork.dispatch("pointerdown", { button: 0, pointerId: 3, clientY: 68 });
  dom.doc.dispatchEvent({ type: "pointermove", pointerId: 3, clientY: 5 });
  assert.equal(
    dom.manageListEl.children[1].style.getPropertyValue("translate"),
    "0px -47px"
  );
  assert.equal(
    dom.manageListEl.children[0].style.getPropertyValue("translate"),
    "0px 47px"
  );
  assert.equal(dom.manageListEl.children[2].style.getPropertyValue("translate"), "");
  dom.doc.dispatchEvent({ type: "pointerup", pointerId: 3, clientY: 5 });
  await flushMicrotasks();

  for (const row of dom.manageListEl.children) {
    assert.equal(row.style.getPropertyValue("translate"), "");
  }
  assert.deepEqual(
    dom.manageListEl.children.map((el) => el.dataset.cookieStoreId),
    ["firefox-container-3", "firefox-container-2", "firefox-container-1"]
  );
  assert.deepEqual(moveCalls[1], {
    cookieStoreIds: "firefox-container-3",
    position: 0,
  });

  ctrl.destroy();
});

test("Escape cancels an active drag in Manage containers without reordering or closing Manage view", async (t) => {
  const dom = createManagePickerFakeDom();
  const { browserApi, moveCalls } = createTestPickerApi();
  const ctrl = await createPickerController({
    browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  const handle = findHandle(dom.manageListEl.children[0]);
  const expectedTitle = "Drag to reorder (or Up / Down arrow)";
  await handle.dispatch("pointerdown", { button: 0, pointerId: 4, clientY: 21 });
  dom.doc.dispatchEvent({ type: "pointermove", pointerId: 4, clientY: 120 });
  assert.equal(
    dom.manageListEl.classList.contains("manage-container-list--dragging"),
    true
  );
  assert.equal(handle.getAttribute("title"), null);
  assert.equal(
    dom.manageListEl.children[1].style.getPropertyValue("translate"),
    "0px -47px"
  );

  assert.equal(dom.doc.dispatchKeyDown("Escape"), true);
  assert.equal(ctrl.getState().isManaging, true);
  assert.equal(dom.manageView.hidden, false);
  assert.equal(moveCalls.length, 0);
  assert.equal(
    dom.manageListEl.classList.contains("manage-container-list--dragging"),
    false
  );
  assert.equal(handle.getAttribute("title"), expectedTitle);
  for (const row of dom.manageListEl.children) {
    assert.equal(row.style.getPropertyValue("translate"), "");
  }
  assert.equal(dom.announcerEl.textContent, "Reordering Personal canceled");

  // Second Escape with no active drag closes Manage containers back to picker
  assert.equal(dom.doc.dispatchKeyDown("Escape"), true);
  assert.equal(ctrl.getState().isManaging, false);
  assert.equal(dom.manageView.hidden, true);
  assert.equal(dom.pickerView.hidden, false);

  ctrl.destroy();
});

test("keyboard reordering in Manage containers supports Arrow keys on grab handles and Alt+Arrows on row actions", async (t) => {
  const dom = createManagePickerFakeDom();
  const { browserApi, moveCalls } = createTestPickerApi();
  const ctrl = await createPickerController({
    browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  // Focus first grab handle: ArrowUp at index 0 is a no-op
  const personalHandle = findHandle(dom.manageListEl.children[0]);
  personalHandle.focus();
  assert.equal(dom.doc.dispatchKeyDown("ArrowUp", { target: personalHandle }), false);
  assert.equal(moveCalls.length, 0);

  // ArrowDown moves Personal 0 -> 1 and preserves focus on the handle
  assert.equal(dom.doc.dispatchKeyDown("ArrowDown", { target: personalHandle }), true);
  await flushMicrotasks();
  assert.equal(dom.doc.activeElement, personalHandle);
  assert.deepEqual(
    dom.manageListEl.children.map((el) => el.dataset.cookieStoreId),
    ["firefox-container-2", "firefox-container-1", "firefox-container-3"]
  );
  assert.deepEqual(
    dom.listEl.children.map((el) => el.dataset.cookieStoreId),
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
  assert.equal(dom.announcerEl.textContent, "Moved Personal to position 2 of 3");

  // Bare ArrowDown on Edit button does not reorder; Alt+ArrowDown moves row 1 -> 2
  const [editPersonalBtn] = getRowActionButtons(dom.manageListEl.children[1]);
  editPersonalBtn.focus();
  assert.equal(
    dom.doc.dispatchKeyDown("ArrowDown", { target: editPersonalBtn }),
    false
  );
  assert.equal(
    dom.doc.dispatchKeyDown("ArrowDown", { altKey: true, target: editPersonalBtn }),
    true
  );
  await flushMicrotasks();
  assert.equal(dom.doc.activeElement, editPersonalBtn);
  assert.deepEqual(
    dom.manageListEl.children.map((el) => el.dataset.cookieStoreId),
    ["firefox-container-2", "firefox-container-3", "firefox-container-1"]
  );
  assert.equal(
    dom.doc.dispatchKeyDown("ArrowDown", { altKey: true, target: editPersonalBtn }),
    false
  );

  ctrl.destroy();
});

test("failed contextualIdentities.move in Manage containers rolls back both lists, shows error, and keeps UI usable", async (t) => {
  const dom = createManagePickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi({ failMove: true });
  const ctrl = await createPickerController({
    browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  const personalHandle = findHandle(dom.manageListEl.children[0]);
  personalHandle.focus();
  dom.doc.dispatchKeyDown("ArrowDown", { target: personalHandle });
  await flushMicrotasks(10);

  assert.deepEqual(
    dom.manageListEl.children.map((el) => el.dataset.cookieStoreId),
    ["firefox-container-1", "firefox-container-2", "firefox-container-3"]
  );
  assert.deepEqual(
    dom.listEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-1",
      "firefox-container-2",
      "firefox-container-3",
      "firefox-default",
    ]
  );
  assert.equal(dom.errorEl.hidden, false);
  assert.match(dom.errorEl.textContent, /Couldn.t save the new container order/);
  assert.equal(dom.doc.activeElement, findHandle(dom.manageListEl.children[0]));

  // Returning to picker clears error and picker remains usable
  await dom.manageBackBtn.dispatch("click");
  assert.equal(dom.errorEl.hidden, true);
  dom.searchInput.focus();
  dom.doc.dispatchKeyDown("Enter");
  await flushMicrotasks();
  assert.deepEqual(createdTabs, [
    { cookieStoreId: "firefox-container-1", active: true },
  ]);

  ctrl.destroy();
});

test("preview mode (?preview=1) persists reordering in Manage containers across subsequent edits", async (t) => {
  const dom = createManagePickerFakeDom("?preview=1");
  const ctrl = await createPickerController({
    browserApi: undefined,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();
  assert.equal(dom.manageListEl.children.length, 4);
  assert.ok(findHandle(dom.manageListEl.children[0]));

  const firstHandle = findHandle(dom.manageListEl.children[0]);
  firstHandle.focus();
  assert.equal(dom.doc.dispatchKeyDown("ArrowDown", { target: firstHandle }), true);
  await flushMicrotasks();

  // Edit the second row (now Personal) and verify the reordered sequence persists after reloadContainers
  const [editBtn] = getRowActionButtons(dom.manageListEl.children[1]);
  await editBtn.dispatch("click");
  dom.manageNameInput.value = "Home";
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();

  assert.deepEqual(
    dom.manageListEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-2",
      "firefox-container-1",
      "firefox-container-3",
      "firefox-container-4",
    ]
  );
  assert.deepEqual(
    dom.listEl.children.map((el) => el.dataset.cookieStoreId),
    [
      "firefox-container-2",
      "firefox-container-1",
      "firefox-container-3",
      "firefox-container-4",
      "firefox-default",
    ]
  );
  assert.equal(ctrl.getState().allContainers[1].name, "Home");

  ctrl.destroy();
});
