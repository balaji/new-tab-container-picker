import { createListenerRegistry } from "../lib/async.js";
import {
  DEFAULT_CONTAINER_COLORS,
  DEFAULT_CONTAINER_ICONS,
  SAFE_CONTAINER_ICON_URL_RE,
} from "../lib/containers.js";
import { createDragReorderController } from "./drag-reorder.js";
import {
  applyFallbackContainerChange,
  findManageDragHandle,
  renderManageContainerList,
  renderManagePreviewBadge,
  renderRadioGroup,
} from "./manage-renderer.js";
import { createReorderCoordinator } from "./reorder-coordinator.js";

const SAVE_CONTAINER_ERROR = "Couldn\u2019t save the container. Try again.";
const DELETE_CONTAINER_ERROR = "Couldn\u2019t delete the container. Try again.";

/**
 * Manage the inline Manage Containers view (list, add/edit form, and delete confirmation).
 * @param {{
 *   doc: Document,
 *   win?: Window,
 *   client: object,
 *   announcer: { announceImmediate: (text: string) => void },
 *   getContainers: () => Array<object>,
 *   onContainersChanged?: (containers: Array<object>) => void,
 *   onClose?: (options?: { restoreFocus?: boolean }) => void,
 *   setErrorMessage: (message: string) => void,
 * }} deps
 */
export function createContainerManager({
  doc,
  win = globalThis.window,
  client,
  announcer,
  getContainers,
  onContainersChanged,
  onClose,
  setErrorMessage,
}) {
  const byId = (id) => doc.getElementById(id);
  const manageView = byId("manage-view");
  if (!manageView) {
    return {
      open: async () => {},
      close: () => {},
      isOpen: () => false,
      handleEscape: () => false,
      destroy: () => {},
    };
  }
  const pickerView = byId("picker-view");
  const backBtn = byId("manage-back");
  const titleEl = byId("manage-view-title");
  const addBtn = byId("manage-add");
  const listPanel = byId("manage-list-panel");
  const listEl = byId("manage-container-list");
  const emptyEl = byId("manage-empty-state");
  const formEl = byId("manage-form");
  const previewEl = byId("manage-preview");
  const nameInput = byId("manage-name-input");
  const nameErrorEl = byId("manage-name-error");
  const colorGroupEl = byId("manage-color-group");
  const iconGroupEl = byId("manage-icon-group");
  const formCancelBtn = byId("manage-form-cancel");
  const formSubmitBtn = byId("manage-form-submit");
  const deletePanel = byId("manage-delete-panel");
  const deletePreviewEl = byId("manage-delete-preview");
  const deleteMessageEl = byId("manage-delete-message");
  const deleteCancelBtn = byId("manage-delete-cancel");
  const deleteConfirmBtn = byId("manage-delete-confirm");

  let subview = "closed";
  let editingId = null;
  let deletingContainer = null;
  let lastTriggerEl = null;
  let supportedOptions = null;
  let colorInputs = [];
  let iconInputs = [];
  let nameDirty = false;
  let mutating = false;
  let destroyed = false;

  const listeners = createListenerRegistry();

  const dragReorder = createDragReorderController({
    doc,
    win,
    listEl,
    scrollEl: listEl?.parentElement ?? null,
    onCommitReorder: (fromIndex, targetIndex) =>
      reorderCoordinator.commitReorder(fromIndex, targetIndex),
    onCancelDrag: (containerName) => {
      announcer.announceImmediate(
        containerName ? `Reordering ${containerName} canceled` : "Reordering canceled"
      );
    },
  });

  const reorderCoordinator = createReorderCoordinator({
    client,
    announcer,
    getState: () => ({
      containers: getContainers(),
      isManageListOpen: subview === "list",
      mutating,
      destroyed,
    }),
    onContainersReordered: (nextContainers) => {
      onContainersChanged?.(nextContainers);
    },
    onRollback: (restoredContainers, movedCookieStoreId) => {
      onContainersChanged?.(restoredContainers);
      if (subview !== "list") {
        return;
      }
      const hadListFocus = Boolean(doc.activeElement?.closest?.(".manage-item"));
      renderManageList();
      if (!hadListFocus) {
        return;
      }
      const handleEl = findManageDragHandle(listEl, movedCookieStoreId);
      if (handleEl) {
        handleEl.focus?.({ preventScroll: true });
      } else {
        titleEl?.focus?.();
      }
    },
    setErrorMessage,
    animateDomMove: dragReorder.animateMove,
  });

  function getOptions() {
    return (
      supportedOptions ?? {
        colors: DEFAULT_CONTAINER_COLORS,
        icons: DEFAULT_CONTAINER_ICONS,
      }
    );
  }

  const getSelectedColor = () =>
    colorInputs.find((i) => i.checked)?.value ??
    getOptions().colors[0]?.color ??
    "blue";
  const getSelectedIcon = () =>
    iconInputs.find((i) => i.checked)?.value ??
    getOptions().icons[0]?.icon ??
    "fingerprint";

  function setNameError(message) {
    if (nameErrorEl) {
      nameErrorEl.textContent = message ?? "";
      nameErrorEl.hidden = !message;
    }
    if (nameInput) {
      if (message) nameInput.setAttribute("aria-invalid", "true");
      else nameInput.removeAttribute("aria-invalid");
    }
  }

  function renderPreviewBadge(targetEl, container) {
    renderManagePreviewBadge(doc, targetEl, container, getOptions());
  }

  function updateFormPreview() {
    renderPreviewBadge(previewEl, {
      name: nameInput?.value?.trim() || "Container name",
      color: getSelectedColor(),
      icon: getSelectedIcon(),
    });
  }

  function renderRadioOptions(selectedColor, selectedIcon) {
    const { colors, icons } = getOptions();
    colorInputs = renderRadioGroup(doc, {
      groupEl: colorGroupEl,
      name: "container-color",
      idPrefix: "manage-color",
      entries: colors,
      valueKey: "color",
      selectedValue: selectedColor,
      labelClass: "color-swatch",
      decorate(label, entry) {
        label.style?.setProperty?.("--swatch-color", entry.colorCode);
        const dot = doc.createElement("span");
        dot.className = "color-swatch-dot";
        dot.setAttribute("aria-hidden", "true");
        return dot;
      },
    });
    iconInputs = renderRadioGroup(doc, {
      groupEl: iconGroupEl,
      name: "container-icon",
      idPrefix: "manage-icon",
      entries: icons,
      valueKey: "icon",
      selectedValue: selectedIcon,
      labelClass: "icon-swatch",
      decorate(_label, entry) {
        const glyph = doc.createElement("span");
        glyph.setAttribute("aria-hidden", "true");
        const safeUrl =
          entry.iconUrl && SAFE_CONTAINER_ICON_URL_RE.test(entry.iconUrl)
            ? entry.iconUrl
            : null;
        glyph.className = safeUrl
          ? "icon-swatch-glyph icon-swatch-glyph--masked"
          : "icon-swatch-glyph icon-swatch-glyph--dot";
        if (safeUrl) glyph.style?.setProperty?.("--icon-url", `url("${safeUrl}")`);
        return glyph;
      },
    });
  }

  function showSubview(nextSubview) {
    dragReorder.cancelActiveDrag({ announce: false });
    subview = nextSubview;
    if (listPanel) listPanel.hidden = nextSubview !== "list";
    if (formEl) formEl.hidden = nextSubview !== "form";
    if (deletePanel) deletePanel.hidden = nextSubview !== "delete";
    if (addBtn) addBtn.hidden = nextSubview !== "list";
  }

  function renderManageList() {
    renderManageContainerList(doc, {
      listEl,
      emptyEl,
      containers: getContainers(),
      reorderable: reorderCoordinator.canReorder(),
      onEdit: (container, editBtn) => {
        if (!dragReorder.shouldSuppressClick()) {
          openForm(container, editBtn);
        }
      },
      onDelete: (container, deleteBtn) => {
        if (!dragReorder.shouldSuppressClick()) {
          openDeleteConfirm(container, deleteBtn);
        }
      },
      onHandlePointerDown: dragReorder.handlePointerDown,
    });
  }

  function showListView({ focusTarget = titleEl } = {}) {
    editingId = null;
    deletingContainer = null;
    setErrorMessage("");
    setNameError("");
    if (titleEl) titleEl.textContent = "Manage containers";
    showSubview("list");
    renderManageList();
    focusTarget?.focus?.();
  }

  function openForm(container = null, triggerEl = addBtn) {
    lastTriggerEl = triggerEl;
    editingId = container?.cookieStoreId ?? null;
    nameDirty = false;
    setErrorMessage("");
    setNameError("");

    const { colors, icons } = getOptions();
    const initialColor = colors.some((c) => c.color === container?.color)
      ? container.color
      : (colors[0]?.color ?? "blue");
    const initialIcon = icons.some((i) => i.icon === container?.icon)
      ? container.icon
      : (icons[0]?.icon ?? "fingerprint");

    if (titleEl) titleEl.textContent = editingId ? "Edit container" : "New container";
    if (formSubmitBtn) {
      formSubmitBtn.textContent = editingId ? "Save changes" : "Add container";
      formSubmitBtn.disabled = false;
    }
    if (nameInput) nameInput.value = container?.name ?? "";

    renderRadioOptions(initialColor, initialIcon);
    showSubview("form");
    updateFormPreview();
    nameInput?.focus?.();
  }

  function openDeleteConfirm(container, triggerEl = null) {
    lastTriggerEl = triggerEl;
    deletingContainer = container;
    setErrorMessage("");
    if (titleEl) titleEl.textContent = "Delete container";
    if (deleteConfirmBtn) deleteConfirmBtn.disabled = false;
    renderPreviewBadge(deletePreviewEl, container);
    if (deleteMessageEl) {
      deleteMessageEl.textContent = `Delete \u201C${container.name}\u201D? Open tabs in this container will be closed and its cookies and site data will be cleared.`;
    }
    showSubview("delete");
    deleteCancelBtn?.focus?.();
  }

  async function runMutation({
    activeSubview,
    btn,
    action,
    errorText,
    successText,
    fallbackUpdater,
  }) {
    if (mutating) return;
    mutating = true;
    if (btn) btn.disabled = true;
    setErrorMessage("");

    try {
      const result = await action();
      if (destroyed || subview !== activeSubview) return;
      if (!result?.ok) {
        setErrorMessage(errorText);
        announcer.announceImmediate(errorText);
        return;
      }
      const reloaded = await client.reloadContainers({ allowEmpty: true });
      const nextContainers = reloaded ?? fallbackUpdater(getContainers(), result);
      onContainersChanged?.(nextContainers);
      if (destroyed) return;
      mutating = false;
      announcer.announceImmediate(successText);
      showListView({ focusTarget: titleEl });
    } finally {
      mutating = false;
      if (btn) btn.disabled = false;
    }
  }

  async function handleFormSubmit(event) {
    event?.preventDefault?.();
    const name = nameInput?.value?.trim() ?? "";
    if (!name) {
      setNameError("Enter a container name.");
      nameInput?.focus?.();
      return;
    }
    const targetId = editingId;
    const details = { name, color: getSelectedColor(), icon: getSelectedIcon() };
    await runMutation({
      activeSubview: "form",
      btn: formSubmitBtn,
      action: () =>
        targetId
          ? client.updateContainer(targetId, details)
          : client.createContainer(details),
      errorText: SAVE_CONTAINER_ERROR,
      successText: targetId ? `Updated container ${name}` : `Created container ${name}`,
      fallbackUpdater: (prev, result) =>
        applyFallbackContainerChange(prev, targetId, result.container),
    });
  }

  async function handleDeleteConfirm() {
    if (!deletingContainer) return;
    const target = deletingContainer;
    await runMutation({
      activeSubview: "delete",
      btn: deleteConfirmBtn,
      action: () => client.removeContainer(target.cookieStoreId),
      errorText: DELETE_CONTAINER_ERROR,
      successText: `Deleted container ${target.name}`,
      fallbackUpdater: (prev) =>
        prev.filter((c) => c.cookieStoreId !== target.cookieStoreId),
    });
  }

  function returnToList() {
    const focusTarget = lastTriggerEl === addBtn && !addBtn?.hidden ? addBtn : titleEl;
    showListView({ focusTarget });
  }

  function close({ restoreFocus = true } = {}) {
    if (subview === "closed") return;
    dragReorder.cancelActiveDrag({ announce: false });
    subview = "closed";
    editingId = null;
    deletingContainer = null;
    manageView.hidden = true;
    if (pickerView) pickerView.hidden = false;
    setErrorMessage("");
    setNameError("");
    onClose?.({ restoreFocus });
  }

  async function open() {
    if (destroyed) return;
    if (pickerView) pickerView.hidden = true;
    manageView.hidden = false;
    setErrorMessage("");
    showListView({ focusTarget: titleEl });
    announcer.announceImmediate("Manage containers");
    if (!supportedOptions) {
      const loadedOptions = await client.getContainerOptions();
      if (!destroyed) {
        supportedOptions = loadedOptions;
        if (subview === "form") {
          renderRadioOptions(getSelectedColor(), getSelectedIcon());
          updateFormPreview();
        }
      }
    }
  }

  function handleManageKeyDown(event) {
    if (
      subview !== "list" ||
      dragReorder.isDragging() ||
      !reorderCoordinator.canReorder()
    ) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }

    const target = event.target ?? doc.activeElement;
    const itemEl = target?.closest?.(".manage-item");
    if (!itemEl) {
      return;
    }
    const isHandle = Boolean(target?.closest?.(".manage-drag-handle"));
    if (!isHandle && !event.altKey) {
      return;
    }

    const delta = event.key === "ArrowDown" ? 1 : -1;
    if (reorderCoordinator.handleKeyboardReorder(itemEl, delta, target)) {
      event.preventDefault?.();
    }
  }

  listeners.addDom(doc, "keydown", handleManageKeyDown);
  listeners.addDom(listEl, "focusin", (event) => {
    const target = event?.target;
    if (!target?.matches?.(":focus-visible")) {
      return;
    }
    const itemEl = target.closest?.(".manage-item");
    if (!itemEl || itemEl.getAnimations?.().length > 0) {
      return;
    }
    itemEl.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });
  listeners.addDom(backBtn, "click", () => {
    if (subview === "form" || subview === "delete") returnToList();
    else if (subview === "list") close();
  });
  listeners.addDom(addBtn, "click", () => openForm(null, addBtn));
  listeners.addDom(formCancelBtn, "click", returnToList);
  listeners.addDom(formEl, "submit", handleFormSubmit);
  listeners.addDom(nameInput, "input", () => {
    nameDirty = true;
    setNameError("");
    updateFormPreview();
  });
  listeners.addDom(nameInput, "blur", () => {
    if (nameDirty && !(nameInput?.value?.trim() ?? ""))
      setNameError("Enter a container name.");
  });
  listeners.addDom(colorGroupEl, "change", updateFormPreview);
  listeners.addDom(iconGroupEl, "change", updateFormPreview);
  listeners.addDom(deleteCancelBtn, "click", returnToList);
  listeners.addDom(deleteConfirmBtn, "click", handleDeleteConfirm);

  return {
    open,
    close,
    isOpen: () => subview !== "closed",
    handleEscape: () => {
      if (subview === "form" || subview === "delete") {
        returnToList();
        return true;
      }
      if (subview === "list") {
        if (dragReorder.cancelActiveDrag()) {
          return true;
        }
        close();
        return true;
      }
      return false;
    },
    destroy: () => {
      destroyed = true;
      dragReorder.destroy();
      listeners.clear();
    },
  };
}
