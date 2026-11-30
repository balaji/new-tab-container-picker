import { normalizeContainerShortcutsMap } from "../lib/container-shortcuts.js";
import { reorderContainersList, sanitizeColorCode } from "../lib/containers.js";

export const PREVIEW_CONTAINERS = [
  {
    cookieStoreId: "firefox-container-1",
    name: "Personal",
    color: "blue",
    colorCode: "#37adff",
    icon: "fingerprint",
    iconUrl: null,
    isDefault: false,
  },
  {
    cookieStoreId: "firefox-container-2",
    name: "Work",
    color: "orange",
    colorCode: "#ff9f00",
    icon: "briefcase",
    iconUrl: null,
    isDefault: false,
  },
  {
    cookieStoreId: "firefox-container-3",
    name: "Banking",
    color: "green",
    colorCode: "#51cd00",
    icon: "dollar",
    iconUrl: null,
    isDefault: false,
  },
  {
    cookieStoreId: "firefox-container-4",
    name: "Shopping",
    color: "pink",
    colorCode: "#ff4bda",
    icon: "cart",
    iconUrl: null,
    isDefault: false,
  },
  {
    cookieStoreId: "firefox-default",
    name: "Default",
    color: "transparent",
    colorCode: null,
    icon: null,
    iconUrl: null,
    isDefault: true,
  },
];

/**
 * Create an in-memory container store for ?preview=1 CRUD testing.
 */
export function createPreviewContainerStore() {
  let containers = PREVIEW_CONTAINERS.map((c) => ({ ...c }));
  let containerShortcuts = {};
  let nextId = 100;

  return {
    list: () => containers.map((c) => ({ ...c })),
    getShortcuts: () => ({ ...containerShortcuts }),
    saveShortcuts(nextMap) {
      containerShortcuts = normalizeContainerShortcutsMap(nextMap);
      return { ok: true, containerShortcuts: { ...containerShortcuts } };
    },
    create(details) {
      const name = typeof details?.name === "string" ? details.name.trim() : "";
      if (!name || !details?.color || !details?.icon) {
        return { ok: false };
      }
      nextId += 1;
      const created = {
        cookieStoreId: `firefox-container-${nextId}`,
        name,
        color: details.color,
        colorCode: sanitizeColorCode(null, details.color),
        icon: details.icon,
        iconUrl: null,
        isDefault: false,
      };
      const defaultIdx = containers.findIndex((c) => c.isDefault);
      if (defaultIdx >= 0) {
        containers.splice(defaultIdx, 0, created);
      } else {
        containers.push(created);
      }
      return { ok: true, container: { ...created } };
    },
    update(cookieStoreId, details) {
      const name = typeof details?.name === "string" ? details.name.trim() : "";
      const idx = containers.findIndex(
        (c) => c.cookieStoreId === cookieStoreId && !c.isDefault
      );
      if (idx < 0 || !name || !details?.color || !details?.icon) {
        return { ok: false };
      }
      const updated = {
        ...containers[idx],
        name,
        color: details.color,
        colorCode: sanitizeColorCode(null, details.color),
        icon: details.icon,
      };
      containers[idx] = updated;
      return { ok: true, container: { ...updated } };
    },
    remove(cookieStoreId) {
      const before = containers.length;
      containers = containers.filter(
        (c) => c.cookieStoreId !== cookieStoreId || c.isDefault
      );
      const removed = containers.length < before;
      if (removed && Object.hasOwn(containerShortcuts, cookieStoreId)) {
        delete containerShortcuts[cookieStoreId];
      }
      return { ok: removed };
    },
    move(cookieStoreId, targetIndex) {
      const fromIndex = containers.findIndex(
        (c) => c.cookieStoreId === cookieStoreId && !c.isDefault
      );
      if (fromIndex < 0) {
        return { ok: false };
      }
      const result = reorderContainersList(containers, fromIndex, targetIndex);
      if (result.moved) {
        containers = result.containers;
      }
      return { ok: true };
    },
  };
}
