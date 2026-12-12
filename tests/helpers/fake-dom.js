export class FakeClassList {
  constructor(el) {
    this.el = el;
  }
  contains(token) {
    return (this.el.className || "").split(/\s+/).includes(token);
  }
  add(...tokens) {
    for (const token of tokens) {
      this.toggle(token, true);
    }
  }
  remove(...tokens) {
    for (const token of tokens) {
      this.toggle(token, false);
    }
  }
  toggle(token, force) {
    const tokens = new Set((this.el.className || "").split(/\s+/).filter(Boolean));
    const shouldAdd = force === undefined ? !tokens.has(token) : Boolean(force);
    if (shouldAdd) {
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
  removeProperty(k) {
    const prev = this.props.get(k) ?? "";
    this.props.delete(k);
    return prev;
  }
}

function detachNode(node) {
  if (node && typeof node === "object" && node.parentElement) {
    const idx = node.parentElement.children.indexOf(node);
    if (idx >= 0) node.parentElement.children.splice(idx, 1);
    node.parentElement = null;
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
    this.parentElement = null;
    this.listeners = new Map();
    this.capturedPointers = new Set();
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.placeholder = "";
    this._textContent = "";
    this.focused = false;
    this.selected = 0;
    this.scrolledIntoView = 0;
    this.clientTop = 0;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this._offsetHeight = 42;
    this._rect = null;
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
    for (const node of nodes) {
      if (node && typeof node === "object") {
        if (node.parentElement && node.parentElement !== this) detachNode(node);
        node.parentElement = this;
      }
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) {
      if (child && typeof child === "object" && child.parentElement === this) {
        child.parentElement = null;
      }
    }
    this.children = [];
    this.append(...nodes);
  }

  before(node) {
    const parent = this.parentElement;
    if (!parent || !node) return;
    detachNode(node);
    const targetIdx = parent.children.indexOf(this);
    node.parentElement = parent;
    if (targetIdx >= 0) parent.children.splice(targetIdx, 0, node);
    else parent.children.push(node);
  }

  moveBefore(node, referenceNode) {
    if (!node) return;
    detachNode(node);
    node.parentElement = this;
    if (!referenceNode) {
      this.children.push(node);
      return;
    }
    const refIdx = this.children.indexOf(referenceNode);
    if (refIdx >= 0) this.children.splice(refIdx, 0, node);
    else this.children.push(node);
  }

  setPointerCapture(id) {
    this.capturedPointers.add(id);
  }
  releasePointerCapture(id) {
    this.capturedPointers.delete(id);
  }
  hasPointerCapture(id) {
    return this.capturedPointers.has(id);
  }

  closest(selector) {
    const token = selector.startsWith(".") ? selector.slice(1) : null;
    for (let cur = this; cur; cur = cur.parentElement) {
      if (token && cur.classList?.contains(token)) return cur;
    }
    return null;
  }

  get offsetHeight() {
    return this._offsetHeight;
  }
  set offsetHeight(val) {
    this._offsetHeight = val;
  }

  get offsetTop() {
    if (!this.parentElement) return 0;
    const idx = this.parentElement.children.indexOf(this);
    let y = 0;
    for (let i = 0; i < idx; i += 1) {
      y += (this.parentElement.children[i].offsetHeight ?? 42) + 5;
    }
    return y;
  }

  getBoundingClientRect() {
    if (this._rect) return this._rect;
    const top = this.offsetTop;
    const height = this.offsetHeight;
    return { left: 8, top, right: 348, bottom: top + height, width: 340, height };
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

  select() {
    this.selected += 1;
  }

  scrollIntoView() {
    this.scrolledIntoView += 1;
  }

  querySelectorAll(selector) {
    if (selector.startsWith(".")) {
      const token = selector.slice(1);
      return this.children.filter((c) => c.classList?.contains(token));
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
    dispatchEvent(evt) {
      for (const fn of [...(docListeners.get(evt.type) ?? [])]) {
        fn(evt);
      }
    },
  };

  doc.documentElement = new FakeElement("html", doc);
  const searchInput = new FakeElement("input", doc);
  searchInput.id = "container-search";
  const listWrapper = new FakeElement("div", doc);
  listWrapper.className = "list-wrapper";
  listWrapper.offsetHeight = 360;
  listWrapper.clientHeight = 360;
  const listEl = new FakeElement("ul", doc);
  listEl.id = "container-list";
  listWrapper.append(listEl);
  const emptyStateEl = new FakeElement("p", doc);
  emptyStateEl.id = "empty-state";
  emptyStateEl.hidden = true;
  const announcerEl = new FakeElement("div", doc);
  announcerEl.id = "status-announcer";
  const settingsBtn = new FakeElement("button", doc);
  settingsBtn.id = "open-settings";
  const toggleBtn = new FakeElement("button", doc);
  toggleBtn.id = "extension-toggle";
  const pickerHeader = new FakeElement("header", doc);
  pickerHeader.id = "picker-header";
  const manageBtn = new FakeElement("button", doc);
  manageBtn.id = "manage-containers";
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
    ["picker-header", pickerHeader],
    ["manage-containers", manageBtn],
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
      const id = setTimeout(() => cb(Date.now()), 0);
      id.unref?.();
      return id;
    },
    cancelAnimationFrame(id) {
      clearTimeout(id);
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
    listWrapper,
    listEl,
    emptyStateEl,
    announcerEl,
    settingsBtn,
    toggleBtn,
    pickerHeader,
    manageBtn,
    regroupBtn,
    errorEl,
  };
}

export function createOptionsFakeDom() {
  const newTabModeSelect = new FakeElement("setting-new-tab-mode");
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
    ["setting-new-tab-mode", newTabModeSelect],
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
    newTabModeSelect,
    openOnExternalLinkInput,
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
