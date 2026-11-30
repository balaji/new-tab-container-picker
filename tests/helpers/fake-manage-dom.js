import { createPickerFakeDom, FakeElement } from "./fake-dom.js";

/**
 * Extend createPickerFakeDom with all inline Manage Containers view elements.
 * @param {string} [search]
 */
export function createManagePickerFakeDom(search = "") {
  const base = createPickerFakeDom(search);
  const { doc } = base;

  const pickerView = new FakeElement("div", doc);
  pickerView.id = "picker-view";
  const manageView = new FakeElement("section", doc);
  manageView.id = "manage-view";
  manageView.hidden = true;

  const manageBackBtn = new FakeElement("button", doc);
  manageBackBtn.id = "manage-back";
  const manageTitleEl = new FakeElement("h1", doc);
  manageTitleEl.id = "manage-view-title";
  const manageAddBtn = new FakeElement("button", doc);
  manageAddBtn.id = "manage-add";

  const manageListPanel = new FakeElement("div", doc);
  manageListPanel.id = "manage-list-panel";
  const manageListWrapper = new FakeElement("div", doc);
  manageListWrapper.className = "manage-list-wrapper";
  manageListWrapper.offsetHeight = 360;
  manageListWrapper.clientHeight = 360;
  const manageListEl = new FakeElement("ul", doc);
  manageListEl.id = "manage-container-list";
  manageListWrapper.append(manageListEl);
  const origReplace = manageListEl.replaceChildren.bind(manageListEl);
  manageListEl.replaceChildren = (fragment) => {
    origReplace(...(fragment.children ?? [fragment]));
  };
  const manageEmptyEl = new FakeElement("p", doc);
  manageEmptyEl.id = "manage-empty-state";
  manageEmptyEl.hidden = true;
  const manageDefaultContainer = new FakeElement("div", doc);
  manageDefaultContainer.id = "manage-default-container";
  manageDefaultContainer.hidden = true;

  const manageForm = new FakeElement("form", doc);
  manageForm.id = "manage-form";
  manageForm.hidden = true;
  const managePreviewEl = new FakeElement("div", doc);
  managePreviewEl.id = "manage-preview";
  const manageNameField = new FakeElement("div", doc);
  manageNameField.id = "manage-name-field";
  const manageNameInput = new FakeElement("input", doc);
  manageNameInput.id = "manage-name-input";
  const manageNameErrorEl = new FakeElement("p", doc);
  manageNameErrorEl.id = "manage-name-error";
  manageNameErrorEl.hidden = true;
  const manageColorFieldset = new FakeElement("fieldset", doc);
  manageColorFieldset.id = "manage-color-fieldset";
  const manageColorGroup = new FakeElement("div", doc);
  manageColorGroup.id = "manage-color-group";
  const manageIconFieldset = new FakeElement("fieldset", doc);
  manageIconFieldset.id = "manage-icon-fieldset";
  const manageIconGroup = new FakeElement("div", doc);
  manageIconGroup.id = "manage-icon-group";
  const manageShortcutInput = new FakeElement("input", doc);
  manageShortcutInput.id = "manage-shortcut-input";
  const manageShortcutClearBtn = new FakeElement("button", doc);
  manageShortcutClearBtn.id = "manage-shortcut-clear";
  manageShortcutClearBtn.hidden = true;
  const manageShortcutHintEl = new FakeElement("p", doc);
  manageShortcutHintEl.id = "manage-shortcut-hint";
  const manageShortcutErrorEl = new FakeElement("p", doc);
  manageShortcutErrorEl.id = "manage-shortcut-error";
  manageShortcutErrorEl.hidden = true;
  const manageFormCancelBtn = new FakeElement("button", doc);
  manageFormCancelBtn.id = "manage-form-cancel";
  const manageFormSubmitBtn = new FakeElement("button", doc);
  manageFormSubmitBtn.id = "manage-form-submit";

  const manageDeletePanel = new FakeElement("div", doc);
  manageDeletePanel.id = "manage-delete-panel";
  manageDeletePanel.hidden = true;
  const manageDeletePreview = new FakeElement("div", doc);
  manageDeletePreview.id = "manage-delete-preview";
  const manageDeleteMessage = new FakeElement("p", doc);
  manageDeleteMessage.id = "manage-delete-message";
  const manageDeleteCancelBtn = new FakeElement("button", doc);
  manageDeleteCancelBtn.id = "manage-delete-cancel";
  const manageDeleteConfirmBtn = new FakeElement("button", doc);
  manageDeleteConfirmBtn.id = "manage-delete-confirm";

  const manageElements = new Map([
    ["picker-view", pickerView],
    ["manage-view", manageView],
    ["manage-back", manageBackBtn],
    ["manage-view-title", manageTitleEl],
    ["manage-add", manageAddBtn],
    ["manage-list-panel", manageListPanel],
    ["manage-container-list", manageListEl],
    ["manage-empty-state", manageEmptyEl],
    ["manage-default-container", manageDefaultContainer],
    ["manage-form", manageForm],
    ["manage-preview", managePreviewEl],
    ["manage-name-field", manageNameField],
    ["manage-name-input", manageNameInput],
    ["manage-name-error", manageNameErrorEl],
    ["manage-color-fieldset", manageColorFieldset],
    ["manage-color-group", manageColorGroup],
    ["manage-icon-fieldset", manageIconFieldset],
    ["manage-icon-group", manageIconGroup],
    ["manage-shortcut-input", manageShortcutInput],
    ["manage-shortcut-clear", manageShortcutClearBtn],
    ["manage-shortcut-hint", manageShortcutHintEl],
    ["manage-shortcut-error", manageShortcutErrorEl],
    ["manage-form-cancel", manageFormCancelBtn],
    ["manage-form-submit", manageFormSubmitBtn],
    ["manage-delete-panel", manageDeletePanel],
    ["manage-delete-preview", manageDeletePreview],
    ["manage-delete-message", manageDeleteMessage],
    ["manage-delete-cancel", manageDeleteCancelBtn],
    ["manage-delete-confirm", manageDeleteConfirmBtn],
  ]);

  const baseGetById = doc.getElementById;
  doc.getElementById = (id) => manageElements.get(id) ?? baseGetById(id);

  return {
    ...base,
    pickerView,
    manageView,
    manageBackBtn,
    manageTitleEl,
    manageAddBtn,
    manageListPanel,
    manageListWrapper,
    manageListEl,
    manageEmptyEl,
    manageDefaultContainer,
    manageForm,
    managePreviewEl,
    manageNameField,
    manageNameInput,
    manageNameErrorEl,
    manageColorFieldset,
    manageColorGroup,
    manageIconFieldset,
    manageIconGroup,
    manageShortcutInput,
    manageShortcutClearBtn,
    manageShortcutHintEl,
    manageShortcutErrorEl,
    manageFormCancelBtn,
    manageFormSubmitBtn,
    manageDeletePanel,
    manageDeletePreview,
    manageDeleteMessage,
    manageDeleteCancelBtn,
    manageDeleteConfirmBtn,
  };
}
