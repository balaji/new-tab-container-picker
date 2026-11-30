export class FakeClassList {
  constructor(el) {
    this.el = el;
  }
  contains(token) {
    return (this.el.className || "").split(/\s+/).includes(token);
  }
  toggle(token, force) {
    const tokens = new Set((this.el.className || "").split(/\s+/).filter(Boolean));
    if (force) {
      tokens.add(token);
    } else {
      tokens.delete(token);
    }
    this.el.className = [...tokens].join(" ");
  }
}

export class FakeStyle {
  constructor() {
    this.props = new Map();
  }
  setProperty(k, v) {
    this.props.set(k, v);
  }
  getPropertyValue(k) {
    return this.props.get(k) ?? "";
  }
}

export class FakeElement {
  constructor(tagName = "div", doc = null) {
    this.tagName = tagName.toLowerCase();
    this.doc = doc;
    this.id = "";
    this.className = "";
    this.classList = new FakeClassList(this);
    this.style = new FakeStyle();
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.listeners = new Map();
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.placeholder = "";
    this._textContent = "";
    this.focused = false;
    this.scrolledIntoView = 0;
  }

  set textContent(val) {
    this._textContent = String(val);
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return (
      this._textContent +
      this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("")
    );
  }

  setAttribute(k, v) {
    this.attributes.set(k, String(v));
    if (k === "class") this.className = String(v);
    if (k === "id") this.id = String(v);
  }

  getAttribute(k) {
    return this.attributes.get(k) ?? null;
  }

  removeAttribute(k) {
    this.attributes.delete(k);
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = [...nodes];
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(event) {
    for (const fn of this.listeners.get(event.type) ?? []) {
      fn(event);
    }
  }

  async dispatch(type, extra = {}) {
    let prevented = false;
    let stopped = false;
    const event = {
      type,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      ...extra,
    };
    const handlers = [...(this.listeners.get(type) ?? [])];
    await Promise.all(handlers.map((fn) => fn(event)));
    return { prevented, stopped };
  }

  async toggle(nextChecked) {
    this.checked = nextChecked;
    await this.dispatch("change");
  }

  focus() {
    if (this.disabled) return;
    this.focused = true;
    if (this.doc) {
      this.doc.activeElement = this;
    }
    if (this.listeners.has("focus")) {
      return this.dispatch("focus");
    }
    return undefined;
  }

  async blur() {
    this.focused = false;
    await this.dispatch("blur");
  }

  scrollIntoView() {
    this.scrolledIntoView += 1;
  }

  querySelectorAll(selector) {
    if (selector === ".container-item") {
      return this.children.filter((c) => c.classList.contains("container-item"));
    }
    return [];
  }
}

export function createPickerFakeDom(search = "") {
  const docListeners = new Map();
  const winListeners = new Map();

  const doc = {
    documentElement: null,
    activeElement: null,
    getElementById: (id) => elementsById.get(id) ?? null,
    createElement: (tag) => new FakeElement(tag, doc),
    createElementNS: (_ns, tag) => new FakeElement(tag, doc),
    createDocumentFragment: () => {
      const frag = new FakeElement("fragment", doc);
      return {
        append: (...nodes) => frag.children.push(...nodes),
        get children() {
          return frag.children;
        },
        [Symbol.iterator]: () => frag.children[Symbol.iterator](),
      };
    },
    hasFocus: () => true,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchKeyDown(key, extra = {}) {
      let prevented = false;
      const evt = {
        type: "keydown",
        key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        target: doc.activeElement ?? searchInput,
        preventDefault() {
          prevented = true;
        },
        ...extra,
      };
      for (const fn of docListeners.get("keydown") ?? []) {
        fn(evt);
      }
      return prevented;
    },
  };

  doc.documentElement = new FakeElement("html", doc);
  const searchInput = new FakeElement("input", doc);
  searchInput.id = "container-search";
  const listEl = new FakeElement("ul", doc);
  listEl.id = "container-list";
  const emptyStateEl = new FakeElement("p", doc);
  emptyStateEl.id = "empty-state";
  emptyStateEl.hidden = true;
  const announcerEl = new FakeElement("div", doc);
  announcerEl.id = "status-announcer";
  const settingsBtn = new FakeElement("button", doc);
  settingsBtn.id = "open-settings";
  const toggleBtn = new FakeElement("button", doc);
  toggleBtn.id = "extension-toggle";
  const regroupBtn = new FakeElement("button", doc);
  regroupBtn.id = "regroup-tabs";
  regroupBtn.hidden = true;
  const targetUrlBanner = new FakeElement("div", doc);
  targetUrlBanner.id = "target-url-banner";
  targetUrlBanner.hidden = true;
  const targetUrlText = new FakeElement("span", doc);
  targetUrlText.id = "target-url-text";
  const errorEl = new FakeElement("p", doc);
  errorEl.id = "picker-error";
  errorEl.hidden = true;

  const elementsById = new Map([
    ["container-search", searchInput],
    ["container-list", listEl],
    ["empty-state", emptyStateEl],
    ["status-announcer", announcerEl],
    ["open-settings", settingsBtn],
    ["extension-toggle", toggleBtn],
    ["regroup-tabs", regroupBtn],
    ["target-url-banner", targetUrlBanner],
    ["target-url-text", targetUrlText],
    ["picker-error", errorEl],
  ]);

  const origReplace = listEl.replaceChildren.bind(listEl);
  listEl.replaceChildren = (fragment) => {
    origReplace(...(fragment.children ?? [fragment]));
  };

  const win = {
    location: { search },
    closed: false,
    close() {
      this.closed = true;
    },
    requestAnimationFrame(cb) {
      cb();
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  return {
    doc,
    win,
    searchInput,
    listEl,
    emptyStateEl,
    announcerEl,
    settingsBtn,
    toggleBtn,
    regroupBtn,
    errorEl,
  };
}

export function createOptionsFakeDom() {
  const openOnNewTabInput = new FakeElement("setting-open-on-new-tab");
  const openOnExternalLinkInput = new FakeElement("setting-open-on-external-link");
  const autoOpenInput = new FakeElement("setting-auto-open");
  const groupByContainerInput = new FakeElement("setting-group-by-container");
  const containerGroupOrderSelect = new FakeElement("setting-container-group-order");
  const containerGroupOrderRow = new FakeElement("setting-container-group-order-row");
  const shortcutInput = new FakeElement("setting-shortcut");
  const resetBtn = new FakeElement("shortcut-reset");
  const clearBtn = new FakeElement("shortcut-clear");
  const statusEl = {
    id: "save-status",
    textContent: "",
    className: "save-status",
  };

  const byId = new Map([
    ["setting-open-on-new-tab", openOnNewTabInput],
    ["setting-open-on-external-link", openOnExternalLinkInput],
    ["setting-auto-open", autoOpenInput],
    ["setting-group-by-container", groupByContainerInput],
    ["setting-container-group-order", containerGroupOrderSelect],
    ["setting-container-group-order-row", containerGroupOrderRow],
    ["setting-shortcut", shortcutInput],
    ["shortcut-reset", resetBtn],
    ["shortcut-clear", clearBtn],
    ["save-status", statusEl],
  ]);

  const winListeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    async dispatchFocus() {
      const handlers = [...(winListeners.get("focus") ?? [])];
      await Promise.all(handlers.map((fn) => fn({ type: "focus" })));
    },
  };

  const doc = {
    getElementById: (id) => byId.get(id) ?? null,
  };

  return {
    doc,
    win,
    winListeners,
    openOnNewTabInput,
    openOnExternalLinkInput,
    autoOpenInput,
    groupByContainerInput,
    containerGroupOrderSelect,
    containerGroupOrderRow,
    shortcutInput,
    resetBtn,
    clearBtn,
    statusEl,
  };
}
