import {
  pruneContainerShortcuts,
  resolveContainerShortcuts,
  validateContainerShortcutInput,
} from "../lib/container-shortcuts.js";
import {
  DEFAULT_COOKIE_STORE_ID,
  SAFE_CONTAINER_ICON_URL_RE,
} from "../lib/containers.js";
import {
  applyFallbackContainerChange,
  renderManagePreviewBadge,
  renderRadioGroup,
} from "./manage-renderer.js";

const SAVE_CONTAINER_ERROR = "Couldn\u2019t save the container. Try again.";
const SAVE_SHORTCUT_ERROR = "Couldn\u2019t save the shortcut. Try again.";
const PARTIAL_SHORTCUT_ERROR =
  "Container saved, but couldn\u2019t save its shortcut. Try again.";

/**
 * Control the Add/Edit container and shortcut form inside Manage Containers.
 * @param {{
 *   doc: Document,
 *   client: object,
 *   announcer: { announceImmediate: (text: string) => void },
 *   listeners: ReturnType<import("../lib/async.js").createListenerRegistry>,
 *   getContainers: () => Array<object>,
 *   getCustomShortcuts: () => Record<string, string>,
 *   getOptions: () => { colors: ReadonlyArray<object>, icons: ReadonlyArray<object> },
 *   isDestroyed: () => boolean,
 *   isFormOpen: () => boolean,
 *   isMutating: () => boolean,
 *   setMutating: (value: boolean) => void,
 *   runMutation: (config: object) => Promise<void>,
 *   onShortcutsChanged?: (shortcuts: Record<string, string>) => void,
 *   setErrorMessage: (message: string) => void,
 *   showSubview: (subview: string) => void,
 *   showListView: (options?: { focusTarget?: HTMLElement | null }) => void,
 *   onOpenForm?: (triggerEl: HTMLElement | null) => void,
 * }} deps
 */
export function createManageForm({
  doc,
  client,
  announcer,
  listeners,
  getContainers,
  getCustomShortcuts,
  getOptions,
  isDestroyed,
  isFormOpen,
  isMutating,
  setMutating,
  runMutation,
  onShortcutsChanged,
  setErrorMessage,
  showSubview,
  showListView,
  onOpenForm,
}) {
  const byId = (id) => doc.getElementById(id);
  const titleEl = byId("manage-view-title");
  const formEl = byId("manage-form");
  const previewEl = byId("manage-preview");
  const nameFieldEl = byId("manage-name-field");
  const nameInput = byId("manage-name-input");
  const nameErrorEl = byId("manage-name-error");
  const colorFieldsetEl = byId("manage-color-fieldset");
  const colorGroupEl = byId("manage-color-group");
  const iconFieldsetEl = byId("manage-icon-fieldset");
  const iconGroupEl = byId("manage-icon-group");
  const shortcutInput = byId("manage-shortcut-input");
  const shortcutClearBtn = byId("manage-shortcut-clear");
  const shortcutHintEl = byId("manage-shortcut-hint");
  const shortcutErrorEl = byId("manage-shortcut-error");
  const formSubmitBtn = byId("manage-form-submit");

  let editingId = null;
  let isDefaultMode = false;
  let colorInputs = [];
  let iconInputs = [];
  let nameDirty = false;

  const getSelectedColor = () =>
    colorInputs.find((i) => i.checked)?.value ??
    getOptions().colors[0]?.color ??
    "blue";
  const getSelectedIcon = () =>
    iconInputs.find((i) => i.checked)?.value ??
    getOptions().icons[0]?.icon ??
    "fingerprint";

  function setFieldError(inputEl, errorEl, message) {
    if (errorEl) {
      errorEl.textContent = message ?? "";
      errorEl.hidden = !message;
    }
    if (inputEl) {
      if (message) inputEl.setAttribute("aria-invalid", "true");
      else inputEl.removeAttribute("aria-invalid");
    }
  }

  function resetErrors() {
    setFieldError(nameInput, nameErrorEl, "");
    setFieldError(shortcutInput, shortcutErrorEl, "");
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

  function computeDraftShortcutState() {
    const containers = getContainers();
    const customShortcuts = getCustomShortcuts() ?? {};
    const draftId = editingId ?? "__draft_new_container__";
    const trimmedName = isDefaultMode ? "Default" : (nameInput?.value?.trim() ?? "");

    const draftContainers = editingId
      ? containers.map((c) =>
          c.cookieStoreId === editingId ? { ...c, name: trimmedName } : c
        )
      : [
          ...containers,
          { cookieStoreId: draftId, name: trimmedName, isDefault: false },
        ];

    const customWithoutTarget = { ...customShortcuts };
    delete customWithoutTarget[draftId];
    const withoutOverride = resolveContainerShortcuts(
      draftContainers,
      customWithoutTarget
    );
    const autoChar = withoutOverride.auto.get(draftId) ?? null;

    const rawShortcut = shortcutInput?.value ?? "";
    const validation = validateContainerShortcutInput(rawShortcut, {
      containers,
      customShortcuts,
      excludeCookieStoreId: editingId,
    });

    if (rawShortcut.trim().length === 0) {
      return {
        previewChar: autoChar,
        isCustomPreview: false,
        hint: autoChar
          ? `Automatic shortcut: ${autoChar}`
          : "No automatic shortcut available \u2014 enter a letter or digit.",
      };
    }

    if (validation.valid && validation.char) {
      const displaced = draftContainers.find(
        (c) =>
          c.cookieStoreId !== draftId &&
          withoutOverride.auto.get(c.cookieStoreId) === validation.char
      );
      return {
        previewChar: validation.char,
        isCustomPreview: true,
        hint: displaced
          ? `Custom shortcut: ${validation.char} (replaces ${displaced.name}\u2019s automatic shortcut)`
          : `Custom shortcut: ${validation.char}`,
      };
    }

    return {
      previewChar: autoChar,
      isCustomPreview: false,
      hint: autoChar
        ? `Automatic shortcut: ${autoChar}`
        : "Enter a single letter or digit.",
    };
  }

  function updateFormPreview() {
    const rawShortcut = shortcutInput?.value ?? "";
    if (shortcutClearBtn) {
      shortcutClearBtn.hidden = rawShortcut.trim().length === 0;
    }

    const { previewChar, isCustomPreview, hint } = computeDraftShortcutState();
    if (shortcutHintEl) {
      shortcutHintEl.textContent = hint;
    }

    renderManagePreviewBadge(
      doc,
      previewEl,
      {
        name: isDefaultMode
          ? "Default"
          : nameInput?.value?.trim() || "Container name",
        color: getSelectedColor(),
        icon: getSelectedIcon(),
        isDefault: isDefaultMode,
        shortcutChar: previewChar,
        isCustomShortcut: isCustomPreview,
      },
      getOptions()
    );
  }

  function open(container = null, triggerEl = null) {
    onOpenForm?.(triggerEl);
    editingId = container?.cookieStoreId ?? null;
    isDefaultMode = editingId === DEFAULT_COOKIE_STORE_ID;
    nameDirty = false;
    setErrorMessage("");
    resetErrors();

    if (nameFieldEl) nameFieldEl.hidden = isDefaultMode;
    if (colorFieldsetEl) colorFieldsetEl.hidden = isDefaultMode;
    if (iconFieldsetEl) iconFieldsetEl.hidden = isDefaultMode;

    if (titleEl) {
      titleEl.textContent = isDefaultMode
        ? "Edit Default shortcut"
        : editingId
          ? "Edit container"
          : "New container";
    }
    if (formSubmitBtn) {
      formSubmitBtn.textContent = isDefaultMode
        ? "Save shortcut"
        : editingId
          ? "Save changes"
          : "Add container";
      formSubmitBtn.disabled = false;
    }

    if (nameInput) nameInput.value = container?.name ?? "";
    if (shortcutInput) {
      shortcutInput.value = editingId
        ? (getCustomShortcuts()?.[editingId] ?? "")
        : "";
    }

    if (!isDefaultMode) {
      const { colors, icons } = getOptions();
      const initialColor = colors.some((c) => c.color === container?.color)
        ? container.color
        : (colors[0]?.color ?? "blue");
      const initialIcon = icons.some((i) => i.icon === container?.icon)
        ? container.icon
        : (icons[0]?.icon ?? "fingerprint");
      renderRadioOptions(initialColor, initialIcon);
    }

    showSubview("form");
    updateFormPreview();
    (isDefaultMode ? shortcutInput : nameInput)?.focus?.();
  }

  async function saveDefaultShortcut(char) {
    if (isMutating()) return;
    setMutating(true);
    if (formSubmitBtn) formSubmitBtn.disabled = true;
    setErrorMessage("");

    try {
      const nextMap = pruneContainerShortcuts(getCustomShortcuts(), getContainers());
      if (char) nextMap[DEFAULT_COOKIE_STORE_ID] = char;
      else delete nextMap[DEFAULT_COOKIE_STORE_ID];

      const res = await client.saveContainerShortcuts(nextMap);
      if (isDestroyed() || !isFormOpen()) return;
      if (!res?.ok) {
        setErrorMessage(SAVE_SHORTCUT_ERROR);
        announcer.announceImmediate(SAVE_SHORTCUT_ERROR);
        return;
      }

      setMutating(false);
      onShortcutsChanged?.(res.containerShortcuts);
      announcer.announceImmediate(
        char
          ? "Updated shortcut for Default"
          : "Reset shortcut for Default to automatic"
      );
      showListView({ focusTarget: titleEl });
    } finally {
      setMutating(false);
      if (formSubmitBtn) formSubmitBtn.disabled = false;
    }
  }

  async function handleSubmit(event) {
    event?.preventDefault?.();

    const containers = getContainers();
    const customShortcuts = getCustomShortcuts() ?? {};
    const shortcutValidation = validateContainerShortcutInput(
      shortcutInput?.value ?? "",
      {
        containers,
        customShortcuts,
        excludeCookieStoreId: editingId,
      }
    );

    if (isDefaultMode) {
      if (!shortcutValidation.valid) {
        setFieldError(shortcutInput, shortcutErrorEl, shortcutValidation.error);
        shortcutInput?.focus?.();
        return;
      }
      await saveDefaultShortcut(shortcutValidation.char ?? null);
      return;
    }

    const name = nameInput?.value?.trim() ?? "";
    if (!name) {
      setFieldError(nameInput, nameErrorEl, "Enter a container name.");
    }
    if (!shortcutValidation.valid) {
      setFieldError(shortcutInput, shortcutErrorEl, shortcutValidation.error);
    }
    if (!name || !shortcutValidation.valid) {
      (!name ? nameInput : shortcutInput)?.focus?.();
      return;
    }

    const targetId = editingId;
    const prevChar = targetId ? (customShortcuts[targetId] ?? null) : null;
    const nextChar = shortcutValidation.char ?? null;
    const details = { name, color: getSelectedColor(), icon: getSelectedIcon() };

    await runMutation({
      activeSubview: "form",
      btn: formSubmitBtn,
      action: () =>
        targetId
          ? client.updateContainer(targetId, details)
          : client.createContainer(details),
      errorText: SAVE_CONTAINER_ERROR,
      successText: targetId
        ? `Updated container ${name}`
        : `Created container ${name}`,
      fallbackUpdater: (prev, result) =>
        applyFallbackContainerChange(prev, targetId, result.container),
      onAfterContainersUpdated: async (result, nextContainers) => {
        const savedId = targetId ?? result.container?.cookieStoreId;
        if (!savedId || nextChar === prevChar) {
          return null;
        }
        const nextMap = pruneContainerShortcuts(getCustomShortcuts(), nextContainers);
        if (nextChar) nextMap[savedId] = nextChar;
        else delete nextMap[savedId];

        const shortcutRes = await client.saveContainerShortcuts(nextMap);
        if (isDestroyed()) return null;
        if (!shortcutRes?.ok) {
          return PARTIAL_SHORTCUT_ERROR;
        }
        onShortcutsChanged?.(shortcutRes.containerShortcuts);
        return null;
      },
    });
  }

  listeners.addDom(formEl, "submit", handleSubmit);
  listeners.addDom(nameInput, "input", () => {
    nameDirty = true;
    setFieldError(nameInput, nameErrorEl, "");
    updateFormPreview();
  });
  listeners.addDom(nameInput, "blur", () => {
    if (nameDirty && !(nameInput?.value?.trim() ?? "")) {
      setFieldError(nameInput, nameErrorEl, "Enter a container name.");
    }
  });
  listeners.addDom(colorGroupEl, "change", updateFormPreview);
  listeners.addDom(iconGroupEl, "change", updateFormPreview);
  listeners.addDom(shortcutInput, "focus", () => {
    shortcutInput?.select?.();
  });
  listeners.addDom(shortcutInput, "input", () => {
    setFieldError(shortcutInput, shortcutErrorEl, "");
    updateFormPreview();
  });
  listeners.addDom(shortcutClearBtn, "click", () => {
    if (shortcutInput) {
      shortcutInput.value = "";
    }
    setFieldError(shortcutInput, shortcutErrorEl, "");
    updateFormPreview();
    shortcutInput?.focus?.();
  });

  return {
    open,
    refreshOptions() {
      if (!isDefaultMode) {
        renderRadioOptions(getSelectedColor(), getSelectedIcon());
      }
      updateFormPreview();
    },
    resetErrors,
    clearEditing() {
      editingId = null;
      isDefaultMode = false;
    },
  };
}
