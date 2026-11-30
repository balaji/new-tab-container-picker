export const SAMPLE_IDENTITIES = [
  {
    cookieStoreId: "firefox-container-1",
    name: "Personal",
    color: "blue",
    colorCode: "#37adff",
    icon: "fingerprint",
    iconUrl: "resource://usercontext-content/fingerprint.svg",
  },
  {
    cookieStoreId: "firefox-container-2",
    name: "Play",
    color: "turquoise",
    colorCode: "#00c79a",
    icon: "circle",
    iconUrl: "resource://usercontext-content/circle.svg",
  },
  {
    cookieStoreId: "firefox-container-3",
    name: "Work",
    color: "orange",
    colorCode: "#ff9f00",
    icon: "briefcase",
    iconUrl: "resource://usercontext-content/briefcase.svg",
  },
];

export function createAnnouncerSpy() {
  const calls = [];
  return {
    calls,
    clear: () => calls.push(["clear"]),
    announceImmediate: (text) => calls.push(["immediate", text]),
  };
}

export function createTestPickerApi({
  identities = SAMPLE_IDENTITIES,
  incognito = false,
  autoOpenSingleMatch = false,
  containersMode = "enabled",
} = {}) {
  const createdTabs = [];
  let openOptionsCalls = 0;

  const browserApi = {
    windows: {
      async getCurrent() {
        return { id: 1, incognito };
      },
    },
    contextualIdentities: {
      async query() {
        if (containersMode === "throw") {
          throw new Error("Contextual identities disabled");
        }
        if (containersMode === "empty") {
          return [];
        }
        return identities.map((c) => ({ ...c }));
      },
    },
    storage: {
      local: {
        async get() {
          return { autoOpenSingleMatch };
        },
      },
    },
    tabs: {
      async create(props) {
        createdTabs.push(props);
        return { id: 100 + createdTabs.length, ...props };
      },
    },
    runtime: {
      async openOptionsPage() {
        openOptionsCalls += 1;
      },
    },
  };

  return {
    browserApi,
    createdTabs,
    getOpenOptionsCalls: () => openOptionsCalls,
  };
}

export function createMockOptionsBrowser(initialStore = {}, options = {}) {
  const localStore = { ...initialStore };
  const onChangedListeners = new Set();
  let commandShortcut = options.shortcut ?? "Ctrl+Shift+U";
  const updateCalls = [];
  const resetCalls = [];
  const permissionRequestCalls = [];
  const permissionRemoveCalls = [];
  const callOrder = [];
  let hasOptionalPerms = options.hasOptionalPerms ?? true;

  const browserApi = {
    storage: {
      local: {
        async get(keys) {
          if (Array.isArray(keys)) {
            const out = {};
            for (const k of keys) {
              if (k in localStore) out[k] = localStore[k];
            }
            return out;
          }
          return { ...localStore };
        },
        async set(updates) {
          callOrder.push(["storage.set", updates]);
          if (options.failWrite) {
            throw new Error("Write failed");
          }
          const changes = {};
          for (const [k, v] of Object.entries(updates)) {
            const oldValue = localStore[k];
            localStore[k] = v;
            changes[k] = { oldValue, newValue: v };
          }
          for (const fn of [...onChangedListeners]) {
            fn(changes, "local");
          }
        },
      },
      onChanged: {
        addListener(fn) {
          onChangedListeners.add(fn);
        },
        removeListener(fn) {
          onChangedListeners.delete(fn);
        },
      },
    },
    permissions: {
      async contains() {
        return hasOptionalPerms;
      },
      async request(req) {
        callOrder.push(["permissions.request", req]);
        permissionRequestCalls.push(req);
        if (options.throwPermission) {
          throw new Error("Gesture missing");
        }
        if (options.grantPermission === false) {
          return false;
        }
        hasOptionalPerms = true;
        return true;
      },
      async remove(req) {
        callOrder.push(["permissions.remove", req]);
        permissionRemoveCalls.push(req);
        return true;
      },
    },
    commands: {
      async getAll() {
        return [{ name: "_execute_action", shortcut: commandShortcut }];
      },
      async update({ name, shortcut }) {
        callOrder.push(["commands.update", { name, shortcut }]);
        if (options.failCommandUpdate) {
          throw new Error("Shortcut in use by Firefox");
        }
        updateCalls.push({ name, shortcut });
        commandShortcut = shortcut;
      },
      async reset(name) {
        if (options.failCommandReset) {
          throw new Error("Reset failed");
        }
        resetCalls.push(name);
        commandShortcut = "Ctrl+Shift+U";
      },
    },
  };

  return {
    browserApi,
    localStore,
    onChangedListeners,
    updateCalls,
    resetCalls,
    permissionRequestCalls,
    permissionRemoveCalls,
    callOrder,
    setCommandShortcut(val) {
      commandShortcut = val;
    },
    emitExternalChange(changes, areaName = "local") {
      for (const fn of [...onChangedListeners]) {
        fn(changes, areaName);
      }
    },
  };
}
