import { createListenerRegistry } from "../lib/async.js";
import { pruneContainerShortcuts } from "../lib/container-shortcuts.js";
import {
  DEFAULT_CONTAINER_COLORS,
  DEFAULT_CONTAINER_ICONS,
} from "../lib/containers.js";
import { createDragReorderController } from "./drag-reorder.js";
import { createManageForm } from "./manage-form.js";
import {
  findManageDragHandle,
  renderManageContainerList,
  renderManageDefaultRow,
  renderManagePreviewBadge,
} from "./manage-renderer.js";
import { createReorderCoordinator } from "./reorder-coordinator.js";

const DELETE_CONTAINER_ERROR = "Couldn\u2019t delete the container. Try again.";

/**
 * Manage the inline Manage Containers view (list, add/edit form, and delete confirmation).
 * @param {{
 *   doc: Document,
 *   win?: Window,
 *   client: object,
 *   announcer: { announceImmediate: (text: string) => void },
 *   getContainers: () => Array<object>,
 *   getCustomShortcuts?: () => Record<string, string>,
 *   getResolvedShortcuts?: () => { merged: Map<string, string>, custom: Map<string, string> },
 *   onContainersChanged?: (containers: Array<object>) => void,
 *   onShortcutsChanged?: (shortcuts: Record<string, string>) => void,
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
  getCustomShortcuts = () => ({}),
  getResolvedShortcuts = () => ({ merged: new Map(), custom: new Map() }),
  onContainersChanged,
  onShortcutsChanged,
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
      onShortcutsChanged: () => {},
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
  const defaultContainerEl = byId("manage-default-container");
  const formEl = byId("manage-form");
  const formCancelBtn = byId("manage-form-cancel");
  const deletePanel = byId("manage-delete-panel");
  const deletePreviewEl = byId("manage-delete-preview");
  const deleteMessageEl = byId("manage-delete-message");
  const deleteCancelBtn = byId("manage-delete-cancel");
  const deleteConfirmBtn = byId("manage-delete-confirm");

  let subview = "closed";
  let deletingContainer = null;
  let lastTriggerEl = null;
  let supportedOptions = null;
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

  function renderPreviewBadge(targetEl, container) {
    renderManagePreviewBadge(doc, targetEl, container, getOptions());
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
    const containers = getContainers();
    const { merged, custom } = getResolvedShortcuts();
    renderManageContainerList(doc, {
      listEl,
      emptyEl,
      containers,
      reorderable: reorderCoordinator.canReorder(),
      shortcutChars: merged,
      customShortcutChars: custom,
      onEdit: (container, editBtn) => {
        if (!dragReorder.shouldSuppressClick()) {
          manageForm.open(container, editBtn);
        }
      },
      onDelete: (container, deleteBtn) => {
        if (!dragReorder.shouldSuppressClick()) {
          openDeleteConfirm(container, deleteBtn);
        }
      },
      onHandlePointerDown: dragReorder.handlePointerDown,
    });
    renderManageDefaultRow(doc, {
      containerEl: defaultContainerEl,
      defaultContainer: containers.find((c) => c.isDefault) ?? null,
      shortcutChars: merged,
      customShortcutChars: custom,
      onEdit: (container, editBtn) => {
        if (!dragReorder.shouldSuppressClick()) {
          manageForm.open(container, editBtn);
        }
      },
    });
  }

  function showListView({ focusTarget = titleEl } = {}) {
    manageForm.clearEditing();
    deletingContainer = null;
    setErrorMessage("");
    manageForm.resetErrors();
    if (titleEl) titleEl.textContent = "Manage containers";
    showSubview("list");
    renderManageList();
    focusTarget?.focus?.();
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
    onAfterContainersUpdated,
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
      const postWarning = await onAfterContainersUpdated?.(result, nextContainers);
      if (destroyed) return;
      mutating = false;
      showListView({ focusTarget: titleEl });
      if (postWarning) {
        setErrorMessage(postWarning);
        announcer.announceImmediate(postWarning);
      } else {
        announcer.announceImmediate(successText);
      }
    } finally {
      mutating = false;
      if (btn) btn.disabled = false;
    }
  }

  const manageForm = createManageForm({
    doc,
    client,
    announcer,
    listeners,
    getContainers,
    getCustomShortcuts,
    getOptions,
    isDestroyed: () => destroyed,
    isFormOpen: () => subview === "form",
    isMutating: () => mutating,
    setMutating: (val) => {
      mutating = val;
    },
    runMutation,
    onShortcutsChanged,
    setErrorMessage,
    showSubview,
    showListView,
    onOpenForm: (triggerEl) => {
      lastTriggerEl = triggerEl;
    },
  });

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
      onAfterContainersUpdated: async (_result, nextContainers) => {
        const currentShortcuts = getCustomShortcuts() ?? {};
        if (!Object.hasOwn(currentShortcuts, target.cookieStoreId)) {
          return null;
        }
        const pruned = pruneContainerShortcuts(currentShortcuts, nextContainers);
        const res = await client.saveContainerShortcuts(pruned);
        if (!destroyed && res?.ok) {
          onShortcutsChanged?.(res.containerShortcuts);
        }
        return null;
      },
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
    manageForm.clearEditing();
    deletingContainer = null;
    manageView.hidden = true;
    if (pickerView) pickerView.hidden = false;
    setErrorMessage("");
    manageForm.resetErrors();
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
          manageForm.refreshOptions();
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
    if (!itemEl || itemEl.classList?.contains("manage-item--default")) {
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
  listeners.addDom(addBtn, "click", () => manageForm.open(null, addBtn));
  listeners.addDom(formCancelBtn, "click", returnToList);
  listeners.addDom(deleteCancelBtn, "click", returnToList);
  listeners.addDom(deleteConfirmBtn, "click", handleDeleteConfirm);

  return {
    open,
    close,
    isOpen: () => subview !== "closed",
    onShortcutsChanged: () => {
      if (subview === "list") {
        renderManageList();
      }
    },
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
