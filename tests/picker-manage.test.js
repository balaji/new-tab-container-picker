import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createPickerController } from "../src/picker/picker.js";
import { createManagePickerFakeDom } from "./helpers/fake-manage-dom.js";
import { createTestPickerApi, SAMPLE_IDENTITIES } from "./helpers/mock-ui-browser.js";

const flushMicrotasks = async (steps = 6) => {
  for (let i = 0; i < steps; i += 1) {
    await Promise.resolve();
  }
};

function getRadioInputs(groupEl) {
  return groupEl.children.filter((el) => el.tagName === "input");
}

function getRowActionButtons(rowEl) {
  const actionsDiv = rowEl.children.find((c) => c.className === "manage-item-actions");
  return actionsDiv?.children ?? [];
}

test("Manage containers opens inline view, suspends picker shortcuts, and restores focus on Back/Escape", async () => {
  const dom = createManagePickerFakeDom();
  const { browserApi, createdTabs } = createTestPickerApi();
  const ctrl = await createPickerController({
    browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  assert.equal(dom.manageBtn.hidden, false);
  assert.equal(dom.manageView.hidden, true);
  assert.equal(dom.pickerView.hidden, false);

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  assert.equal(ctrl.getState().isManaging, true);
  assert.equal(dom.pickerView.hidden, true);
  assert.equal(dom.manageView.hidden, false);
  assert.equal(dom.manageListEl.children.length, 3);
  assert.equal(dom.doc.activeElement, dom.manageTitleEl);

  // Picker keyboard shortcuts are suspended while Manage view is open
  dom.doc.dispatchKeyDown("ArrowDown");
  dom.doc.dispatchKeyDown("Enter");
  await flushMicrotasks();
  assert.equal(createdTabs.length, 0);
  assert.equal(dom.win.closed, false);

  // Escape closes Manage view and restores focus to Manage containers button
  assert.equal(dom.doc.dispatchKeyDown("Escape"), true);
  assert.equal(ctrl.getState().isManaging, false);
  assert.equal(dom.manageView.hidden, true);
  assert.equal(dom.pickerView.hidden, false);
  assert.equal(dom.doc.activeElement, dom.manageBtn);

  // Re-open and close via Back button
  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();
  assert.equal(ctrl.getState().isManaging, true);
  await dom.manageBackBtn.dispatch("click");
  assert.equal(ctrl.getState().isManaging, false);
  assert.equal(dom.manageView.hidden, true);

  ctrl.destroy();
});

test("Manage containers validates name, creates container, and refreshes picker list & shortcuts", async () => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({ autoOpenSingleMatch: true });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  await dom.manageAddBtn.dispatch("click");
  assert.equal(dom.manageTitleEl.textContent, "New container");
  assert.equal(dom.manageForm.hidden, false);
  assert.equal(dom.manageAddBtn.hidden, true);
  assert.equal(dom.doc.activeElement, dom.manageNameInput);

  // Submitting blank name shows inline error and focuses input without calling API
  dom.manageNameInput.value = "   ";
  await dom.manageForm.dispatch("submit");
  assert.equal(api.createCalls.length, 0);
  assert.equal(dom.manageNameErrorEl.hidden, false);
  assert.equal(dom.manageNameInput.getAttribute("aria-invalid"), "true");
  assert.equal(dom.doc.activeElement, dom.manageNameInput);

  // Typing clears error and updates live preview
  dom.manageNameInput.value = "Research";
  await dom.manageNameInput.dispatch("input");
  assert.equal(dom.manageNameErrorEl.hidden, true);
  assert.equal(dom.manageNameInput.getAttribute("aria-invalid"), null);
  assert.match(dom.managePreviewEl.textContent, /Research/);

  // Select purple color and gift icon
  for (const input of getRadioInputs(dom.manageColorGroup)) {
    input.checked = input.value === "purple";
  }
  await dom.manageColorGroup.dispatch("change");
  for (const input of getRadioInputs(dom.manageIconGroup)) {
    input.checked = input.value === "gift";
  }
  await dom.manageIconGroup.dispatch("change");

  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();

  assert.deepEqual(api.createCalls, [
    { name: "Research", color: "purple", icon: "gift" },
  ]);
  assert.equal(dom.manageForm.hidden, true);
  assert.equal(dom.manageListEl.children.length, 4);
  assert.equal(dom.listEl.children.length, 5);
  assert.equal(ctrl.getState().allContainers[3].name, "Research");

  ctrl.destroy();
});

test("Manage containers supports editing and canceling without saving", async () => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi();
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  // Open Edit on second container ("Play")
  const [editPlayBtn] = getRowActionButtons(dom.manageListEl.children[1]);
  await editPlayBtn.dispatch("click");
  assert.equal(dom.manageTitleEl.textContent, "Edit container");
  assert.equal(dom.manageFormSubmitBtn.textContent, "Save changes");
  assert.equal(dom.manageNameInput.value, "Play");

  // Escape from form returns to list without closing Manage view
  dom.manageNameInput.value = "Unsaved";
  assert.equal(dom.doc.dispatchKeyDown("Escape"), true);
  assert.equal(ctrl.getState().isManaging, true);
  assert.equal(dom.manageForm.hidden, true);
  assert.equal(api.updateCalls.length, 0);

  // Re-open Edit and save changes to name, color, and icon
  const [editPlayAgain] = getRowActionButtons(dom.manageListEl.children[1]);
  await editPlayAgain.dispatch("click");
  dom.manageNameInput.value = "Gaming";
  await dom.manageNameInput.dispatch("input");
  for (const input of getRadioInputs(dom.manageColorGroup)) {
    input.checked = input.value === "pink";
  }
  await dom.manageColorGroup.dispatch("change");
  for (const input of getRadioInputs(dom.manageIconGroup)) {
    input.checked = input.value === "cart";
  }
  await dom.manageIconGroup.dispatch("change");
  assert.match(
    dom.managePreviewEl.children[0].style.getPropertyValue("--container-icon-url"),
    /cart\.svg/
  );
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();

  assert.equal(api.updateCalls.length, 1);
  assert.equal(api.updateCalls[0].cookieStoreId, "firefox-container-2");
  assert.equal(api.updateCalls[0].name, "Gaming");
  assert.equal(api.updateCalls[0].color, "pink");
  assert.equal(api.updateCalls[0].icon, "cart");
  assert.equal(ctrl.getState().allContainers[1].name, "Gaming");
  assert.equal(ctrl.getState().allContainers[1].color, "pink");
  assert.equal(ctrl.getState().allContainers[1].icon, "cart");

  ctrl.destroy();
});

test("Manage containers confirms deletion and handles removing the last custom container", async () => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({ identities: [SAMPLE_IDENTITIES[0]] });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();
  assert.equal(dom.manageListEl.children.length, 1);

  const [, deleteBtn] = getRowActionButtons(dom.manageListEl.children[0]);
  await deleteBtn.dispatch("click");
  assert.equal(dom.manageDeletePanel.hidden, false);
  assert.match(dom.manageDeleteMessage.textContent, /Personal/);
  assert.equal(dom.doc.activeElement, dom.manageDeleteCancelBtn);

  // Cancel returns to list without removing
  await dom.manageDeleteCancelBtn.dispatch("click");
  assert.equal(dom.manageDeletePanel.hidden, true);
  assert.equal(api.removeCalls.length, 0);

  // Confirm deletion of the last custom container
  const [, deleteAgainBtn] = getRowActionButtons(dom.manageListEl.children[0]);
  await deleteAgainBtn.dispatch("click");
  await dom.manageDeleteConfirmBtn.dispatch("click");
  await flushMicrotasks();

  assert.deepEqual(api.removeCalls, ["firefox-container-1"]);
  assert.equal(dom.manageListEl.children.length, 0);
  assert.equal(dom.manageEmptyEl.hidden, false);
  assert.equal(ctrl.getState().allContainers.length, 1);
  assert.equal(ctrl.getState().allContainers[0].isDefault, true);

  ctrl.destroy();
});

test("Manage containers surfaces API errors cleanly and stays usable", async () => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({
    failCreate: true,
    failUpdate: true,
    failRemove: true,
  });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  // Failed create keeps form open and shows error
  await dom.manageAddBtn.dispatch("click");
  dom.manageNameInput.value = "Banking";
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();
  assert.equal(dom.manageForm.hidden, false);
  assert.equal(dom.errorEl.hidden, false);
  assert.match(dom.errorEl.textContent, /Couldn.t save the container/);

  await dom.manageFormCancelBtn.dispatch("click");
  assert.equal(dom.errorEl.hidden, true);

  // Failed delete keeps confirmation panel open and shows error
  const [, deleteBtn] = getRowActionButtons(dom.manageListEl.children[0]);
  await deleteBtn.dispatch("click");
  await dom.manageDeleteConfirmBtn.dispatch("click");
  await flushMicrotasks();
  assert.equal(dom.manageDeletePanel.hidden, false);
  assert.equal(dom.errorEl.hidden, false);
  assert.match(dom.errorEl.textContent, /Couldn.t delete the container/);

  ctrl.destroy();
});

test("preview mode (?preview=1) supports Manage containers create, update, and remove", async () => {
  const dom = createManagePickerFakeDom("?preview=1");
  const ctrl = await createPickerController({
    browserApi: undefined,
    doc: dom.doc,
    win: dom.win,
  });

  assert.equal(dom.manageBtn.hidden, false);
  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();
  assert.equal(dom.manageListEl.children.length, 4);

  await dom.manageAddBtn.dispatch("click");
  dom.manageNameInput.value = "Travel";
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();
  assert.equal(dom.manageListEl.children.length, 5);
  assert.equal(ctrl.getState().allContainers[4].name, "Travel");

  const [editTravelBtn] = getRowActionButtons(dom.manageListEl.children[4]);
  await editTravelBtn.dispatch("click");
  dom.manageNameInput.value = "Trips";
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();
  assert.equal(ctrl.getState().allContainers[4].name, "Trips");

  const [, deleteTripsBtn] = getRowActionButtons(dom.manageListEl.children[4]);
  await deleteTripsBtn.dispatch("click");
  await dom.manageDeleteConfirmBtn.dispatch("click");
  await flushMicrotasks();
  assert.equal(dom.manageListEl.children.length, 4);

  ctrl.destroy();
});

test("Manage containers CSS keeps hidden radio inputs out of grid/flex flow", () => {
  const pickerCss = readFileSync(
    new URL("../src/picker/picker.css", import.meta.url),
    "utf8"
  );
  const manageCss = readFileSync(
    new URL("../src/picker/picker-manage.css", import.meta.url),
    "utf8"
  );

  assert.match(pickerCss, /^\.visually-hidden\s*\{/m);
  assert.doesNotMatch(pickerCss, /\.visually-hidden[^{]*:not\(/);

  for (const selector of [".color-swatch-grid", ".icon-swatch-grid", ".icon-swatch"]) {
    const escaped = selector.replace(".", "\\.");
    assert.match(
      manageCss,
      new RegExp(`${escaped}\\s*\\{[^}]*position:\\s*relative;`, "s")
    );
  }
});
