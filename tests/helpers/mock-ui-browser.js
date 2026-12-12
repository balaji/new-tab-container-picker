import { sanitizeColorCode } from "../../src/lib/containers.js";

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
  containerShortcuts = {},
  containersMode = "enabled",
  supportMove = true,
  failMove = false,
  supportManage = true,
  failCreate = false,
  failUpdate = false,
  failRemove = false,
  failSaveSettings = false,
  supportedColors = null,
  supportedIcons = null,
} = {}) {
  const mutableIdentities = identities.map((c) => ({ ...c }));
  const localStore = {
    autoOpenSingleMatch,
    containerShortcuts: { ...containerShortcuts },
  };
  const storageOnChangedListeners = new Set();
  const storageWrites = [];
  const createdTabs = [];
  const moveCalls = [];
  const createCalls = [];
  const updateCalls = [];
  const removeCalls = [];
  let openOptionsCalls = 0;
  let nextContainerId = 100;

  const contextualIdentities = {
    async query() {
      if (containersMode === "throw") {
        throw new Error("Contextual identities disabled");
      }
      if (containersMode === "empty") {
        return [];
      }
      return mutableIdentities.map((c) => ({ ...c }));
    },
  };

  if (supportMove) {
    contextualIdentities.move = async (cookieStoreIds, position) => {
      moveCalls.push({ cookieStoreIds, position });
      if (failMove) {
        throw new Error("Move failed");
      }
      const ids = Array.isArray(cookieStoreIds) ? cookieStoreIds : [cookieStoreIds];
      const moved = [];
      for (const id of ids) {
        const idx = mutableIdentities.findIndex((c) => c.cookieStoreId === id);
        if (idx >= 0) {
          moved.push(...mutableIdentities.splice(idx, 1));
        }
      }
      if (position === -1 || position >= mutableIdentities.length) {
        mutableIdentities.push(...moved);
      } else {
        const clamped = Math.max(0, position);
        mutableIdentities.splice(clamped, 0, ...moved);
      }
    };
  }

  if (supportManage) {
    contextualIdentities.create = async (details) => {
      createCalls.push({ ...details });
      if (failCreate) throw new Error("Create failed");
      nextContainerId += 1;
      const created = {
        cookieStoreId: `firefox-container-${nextContainerId}`,
        name: details.name,
        color: details.color,
        colorCode: sanitizeColorCode(null, details.color),
        icon: details.icon,
        iconUrl: `resource://usercontext-content/${details.icon}.svg`,
      };
      mutableIdentities.push(created);
      return { ...created };
    };

    contextualIdentities.update = async (cookieStoreId, details) => {
      updateCalls.push({ cookieStoreId, ...details });
      if (failUpdate) throw new Error("Update failed");
      const idx = mutableIdentities.findIndex((c) => c.cookieStoreId === cookieStoreId);
      if (idx < 0) throw new Error("Not found");
      const updated = {
        ...mutableIdentities[idx],
        name: details.name,
        color: details.color,
        colorCode: sanitizeColorCode(null, details.color),
        icon: details.icon,
        iconUrl: `resource://usercontext-content/${details.icon}.svg`,
      };
      mutableIdentities[idx] = updated;
      return { ...updated };
    };

    contextualIdentities.remove = async (cookieStoreId) => {
      removeCalls.push(cookieStoreId);
      if (failRemove) throw new Error("Remove failed");
      const idx = mutableIdentities.findIndex((c) => c.cookieStoreId === cookieStoreId);
      if (idx < 0) throw new Error("Not found");
      const [removed] = mutableIdentities.splice(idx, 1);
      return { ...removed };
    };

    if (supportedColors) {
      contextualIdentities.getSupportedColors = async () =>
        supportedColors.map((c) => ({ ...c }));
    }
    if (supportedIcons) {
      contextualIdentities.getSupportedIcons = async () =>
        supportedIcons.map((i) => ({ ...i }));
    }
  }

  const browserApi = {
    windows: {
      async getCurrent() {
        return { id: 1, incognito };
      },
    },
    contextualIdentities,
    storage: {
      local: {
        async get() {
          return {
            ...localStore,
            containerShortcuts: { ...localStore.containerShortcuts },
          };
        },
        async set(updates) {
          storageWrites.push(updates);
          if (failSaveSettings) {
            throw new Error("Storage write failed");
          }
          const changes = {};
          for (const [k, v] of Object.entries(updates)) {
            const oldValue = localStore[k];
            localStore[k] = v;
            changes[k] = { oldValue, newValue: v };
          }
          for (const fn of [...storageOnChangedListeners]) {
            fn(changes, "local");
          }
        },
      },
      onChanged: {
        addListener(fn) {
          storageOnChangedListeners.add(fn);
        },
        removeListener(fn) {
          storageOnChangedListeners.delete(fn);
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
    moveCalls,
    createCalls,
    updateCalls,
    removeCalls,
    storageWrites,
    localStore,
    emitStorageChange(changes, areaName = "local") {
      for (const fn of [...storageOnChangedListeners]) {
        fn(changes, areaName);
      }
    },
    getIdentities: () => mutableIdentities.map((c) => ({ ...c })),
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
  const grantedPermsSet = options.grantedPermissions
    ? new Set(options.grantedPermissions)
    : null;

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
      async contains({ permissions = [] } = {}) {
        if (grantedPermsSet) {
          return permissions.every((p) => grantedPermsSet.has(p));
        }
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
        if (grantedPermsSet) {
          for (const p of req?.permissions ?? []) {
            grantedPermsSet.add(p);
          }
        }
        return true;
      },
      async remove(req) {
        callOrder.push(["permissions.remove", req]);
        permissionRemoveCalls.push(req);
        if (grantedPermsSet) {
          for (const p of req?.permissions ?? []) {
            grantedPermsSet.delete(p);
          }
        }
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
