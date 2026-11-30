import assert from "node:assert/strict";
import test from "node:test";
import { createPickerController } from "../src/picker/picker.js";
import { createManagePickerFakeDom } from "./helpers/fake-manage-dom.js";
import { createTestPickerApi } from "./helpers/mock-ui-browser.js";

const flushMicrotasks = async (steps = 6) => {
  for (let i = 0; i < steps; i += 1) {
    await Promise.resolve();
  }
};

const TECH_IDENTITIES = [
  {
    cookieStoreId: "firefox-container-work",
    name: "Work",
    color: "blue",
    colorCode: "#37adff",
    icon: "briefcase",
    iconUrl: "resource://usercontext-content/briefcase.svg",
  },
  {
    cookieStoreId: "firefox-container-tech",
    name: "Tech",
    color: "yellow",
    colorCode: "#ffcb00",
    icon: "fingerprint",
    iconUrl: "resource://usercontext-content/fingerprint.svg",
  },
  {
    cookieStoreId: "firefox-container-hobby",
    name: "Hobby",
    color: "green",
    colorCode: "#51cd00",
    icon: "pet",
    iconUrl: "resource://usercontext-content/pet.svg",
  },
  {
    cookieStoreId: "firefox-container-social",
    name: "Social",
    color: "orange",
    colorCode: "#ff9f00",
    icon: "chill",
    iconUrl: "resource://usercontext-content/chill.svg",
  },
];

function getRowKbdText(rowEl) {
  const kbd = rowEl.children.find((c) => c.tagName === "kbd");
  return kbd ? kbd.textContent : null;
}

function getRowEditButton(rowEl) {
  const actionsDiv = rowEl.children.find((c) => c.className === "manage-item-actions");
  return actionsDiv?.children?.[0] ?? null;
}

function getRowDeleteButton(rowEl) {
  const actionsDiv = rowEl.children.find((c) => c.className === "manage-item-actions");
  return actionsDiv?.children?.[1] ?? null;
}

test("Auto-open ON shows merged badges and immediately opens custom shortcuts (even shared letters)", async (t) => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({
    identities: TECH_IDENTITIES,
    autoOpenSingleMatch: true,
    containerShortcuts: { "firefox-container-tech": "t" },
  });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  assert.deepEqual(
    dom.listEl.children.map((row) => getRowKbdText(row)),
    ["w", "t", "b", "s", "d"]
  );

  // Typing "t" auto-opens Tech even though "Default" also contains "t"
  dom.searchInput.value = "t";
  await dom.searchInput.dispatch("input");
  await flushMicrotasks();

  assert.deepEqual(api.createdTabs, [
    { cookieStoreId: "firefox-container-tech", active: true },
  ]);
  assert.equal(dom.win.closed, true);
});

test("Auto-open OFF shows only custom badges, ranks custom key first, and opens on Enter", async (t) => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({
    identities: TECH_IDENTITIES,
    autoOpenSingleMatch: false,
    containerShortcuts: { "firefox-container-tech": "x" },
  });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  // Only Tech's custom badge "x" is displayed when Auto-open is off
  assert.deepEqual(
    dom.listEl.children.map((row) => getRowKbdText(row)),
    [null, "x", null, null, null]
  );

  // Typing "x" surfaces Tech at index 0 without auto-opening
  dom.searchInput.value = "x";
  await dom.searchInput.dispatch("input");
  await flushMicrotasks();
  assert.equal(api.createdTabs.length, 0);
  assert.equal(dom.listEl.children.length, 1);
  assert.equal(dom.listEl.children[0].dataset.cookieStoreId, "firefox-container-tech");
  assert.equal(ctrl.getState().activeIndex, 0);

  // Pressing Enter opens Tech
  dom.doc.dispatchKeyDown("Enter");
  await flushMicrotasks();
  assert.deepEqual(api.createdTabs, [
    { cookieStoreId: "firefox-container-tech", active: true },
  ]);
  assert.equal(dom.win.closed, true);
});

test("Auto-open OFF with shared letter prioritizes custom container at index 0 while continuing to type filters normally", async (t) => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({
    identities: TECH_IDENTITIES,
    autoOpenSingleMatch: false,
    containerShortcuts: { "firefox-container-tech": "d" },
  });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  dom.searchInput.value = "d";
  await dom.searchInput.dispatch("input");
  assert.deepEqual(
    dom.listEl.children.map((r) => r.dataset.cookieStoreId),
    ["firefox-container-tech", "firefox-default"]
  );
  assert.equal(ctrl.getState().activeIndex, 0);

  // Typing "de" filters normally to Default
  dom.searchInput.value = "de";
  await dom.searchInput.dispatch("input");
  assert.deepEqual(
    dom.listEl.children.map((r) => r.dataset.cookieStoreId),
    ["firefox-default"]
  );
});

test("Manage containers edits custom shortcuts, updates preview & displaced auto keys, blocks duplicates, and resets", async (t) => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({
    identities: TECH_IDENTITIES,
    autoOpenSingleMatch: true,
  });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  // Manage list shows custom rows + pinned Default row
  assert.equal(dom.manageListEl.children.length, 4);
  assert.deepEqual(
    dom.manageListEl.children.map((r) => getRowKbdText(r)),
    ["w", null, "b", "s"]
  );
  assert.equal(dom.manageDefaultContainer.hidden, false);
  assert.equal(getRowKbdText(dom.manageDefaultContainer.children[0]), "d");

  // Edit Tech -> assign "w" (displaces Work's auto shortcut to "r")
  await getRowEditButton(dom.manageListEl.children[1]).dispatch("click");
  assert.equal(dom.manageNameField.hidden, false);
  assert.equal(dom.manageShortcutClearBtn.hidden, true);
  assert.match(dom.manageShortcutHintEl.textContent, /No automatic shortcut available/);

  dom.manageShortcutInput.value = "W";
  await dom.manageShortcutInput.dispatch("input");
  assert.equal(dom.manageShortcutClearBtn.hidden, false);
  assert.match(
    dom.manageShortcutHintEl.textContent,
    /Custom shortcut: w \(replaces Work.s automatic shortcut\)/
  );
  assert.equal(getRowKbdText(dom.managePreviewEl), "w");

  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();

  assert.deepEqual(ctrl.getState().containerShortcuts, {
    "firefox-container-tech": "w",
  });
  assert.deepEqual(
    dom.manageListEl.children.map((r) => getRowKbdText(r)),
    ["r", "w", "b", "s"]
  );
  assert.deepEqual(
    dom.listEl.children.map((r) => getRowKbdText(r)),
    ["r", "w", "b", "s", "d"]
  );

  // Edit Work -> trying to assign "w" (custom-assigned to Tech) shows inline error
  await getRowEditButton(dom.manageListEl.children[0]).dispatch("click");
  dom.manageShortcutInput.value = "w";
  await dom.manageShortcutInput.dispatch("input");
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();
  assert.equal(dom.manageForm.hidden, false);
  assert.equal(dom.manageShortcutErrorEl.hidden, false);
  assert.match(dom.manageShortcutErrorEl.textContent, /already assigned to Tech/);
  assert.equal(dom.doc.activeElement, dom.manageShortcutInput);
  await dom.manageFormCancelBtn.dispatch("click");

  // Edit Tech and click Reset to revert to automatic (none)
  await getRowEditButton(dom.manageListEl.children[1]).dispatch("click");
  assert.equal(dom.manageShortcutInput.value, "w");
  await dom.manageShortcutClearBtn.dispatch("click");
  assert.equal(dom.manageShortcutInput.value, "");
  assert.equal(dom.manageShortcutClearBtn.hidden, true);
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();

  assert.deepEqual(ctrl.getState().containerShortcuts, {});
  assert.deepEqual(
    dom.manageListEl.children.map((r) => getRowKbdText(r)),
    ["w", null, "b", "s"]
  );
});

test("Manage containers allows editing Default shortcut without calling contextualIdentities.update", async (t) => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({
    identities: TECH_IDENTITIES,
    autoOpenSingleMatch: true,
  });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  const defaultRow = dom.manageDefaultContainer.children[0];
  await getRowEditButton(defaultRow).dispatch("click");
  assert.equal(dom.manageTitleEl.textContent, "Edit Default shortcut");
  assert.equal(dom.manageFormSubmitBtn.textContent, "Save shortcut");
  assert.equal(dom.manageNameField.hidden, true);
  assert.equal(dom.manageColorFieldset.hidden, true);
  assert.equal(dom.manageIconFieldset.hidden, true);
  assert.equal(dom.doc.activeElement, dom.manageShortcutInput);
  assert.equal(dom.manageShortcutInput.selected, 1);

  dom.manageShortcutInput.value = "0";
  await dom.manageShortcutInput.dispatch("input");
  assert.equal(getRowKbdText(dom.managePreviewEl), "0");
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();

  assert.equal(api.updateCalls.length, 0);
  assert.deepEqual(ctrl.getState().containerShortcuts, {
    "firefox-default": "0",
  });
  assert.equal(getRowKbdText(dom.manageDefaultContainer.children[0]), "0");

  await dom.manageBackBtn.dispatch("click");
  dom.searchInput.value = "0";
  await dom.searchInput.dispatch("input");
  await flushMicrotasks();
  assert.deepEqual(api.createdTabs, [
    { cookieStoreId: "firefox-default", active: true },
  ]);
});

test("Creating and deleting containers manage custom shortcuts, and storage.onChanged syncs live", async (t) => {
  const dom = createManagePickerFakeDom();
  const api = createTestPickerApi({
    identities: TECH_IDENTITIES,
    autoOpenSingleMatch: true,
  });
  const ctrl = await createPickerController({
    browserApi: api.browserApi,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();

  // Create new container with custom shortcut "9"
  await dom.manageAddBtn.dispatch("click");
  dom.manageNameInput.value = "Bank";
  await dom.manageNameInput.dispatch("input");
  dom.manageShortcutInput.value = "9";
  await dom.manageShortcutInput.dispatch("input");
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();

  const created = ctrl.getState().allContainers.find((c) => c.name === "Bank");
  assert.ok(created);
  assert.deepEqual(ctrl.getState().containerShortcuts, {
    [created.cookieStoreId]: "9",
  });

  // External storage.onChanged updates Manage and picker badges live
  api.emitStorageChange(
    {
      containerShortcuts: {
        newValue: { [created.cookieStoreId]: "9", "firefox-container-tech": "x" },
      },
    },
    "local"
  );
  assert.deepEqual(ctrl.getState().containerShortcuts, {
    [created.cookieStoreId]: "9",
    "firefox-container-tech": "x",
  });
  assert.equal(getRowKbdText(dom.manageListEl.children[1]), "x");

  // Delete Bank -> removes Bank's custom shortcut from storage while keeping Tech's
  const bankIdx = ctrl
    .getState()
    .allContainers.findIndex((c) => c.cookieStoreId === created.cookieStoreId);
  await getRowDeleteButton(dom.manageListEl.children[bankIdx]).dispatch("click");
  await dom.manageDeleteConfirmBtn.dispatch("click");
  await flushMicrotasks();

  assert.deepEqual(ctrl.getState().containerShortcuts, {
    "firefox-container-tech": "x",
  });
});

test("Preview mode (?preview=1&autoOpen=1) supports setting, editing, and using custom shortcuts", async (t) => {
  const dom = createManagePickerFakeDom("?preview=1&autoOpen=1");
  const ctrl = await createPickerController({
    browserApi: undefined,
    doc: dom.doc,
    win: dom.win,
  });
  t.after(() => ctrl.destroy());

  // Personal (index 0 in preview) has no auto shortcut
  assert.equal(getRowKbdText(dom.listEl.children[0]), null);

  await dom.manageBtn.dispatch("click");
  await flushMicrotasks();
  await getRowEditButton(dom.manageListEl.children[0]).dispatch("click");
  dom.manageShortcutInput.value = "q";
  await dom.manageShortcutInput.dispatch("input");
  await dom.manageForm.dispatch("submit");
  await flushMicrotasks();

  assert.equal(getRowKbdText(dom.listEl.children[0]), "q");

  await dom.manageBackBtn.dispatch("click");
  dom.searchInput.value = "q";
  await dom.searchInput.dispatch("input");
  assert.match(dom.announcerEl.textContent, /Preview selected: Personal/);
});
