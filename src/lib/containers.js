export const DEFAULT_COOKIE_STORE_ID = "firefox-default";

export const FIREFOX_COLOR_FALLBACKS = Object.freeze({
  blue: "#37adff",
  turquoise: "#00c79a",
  green: "#51cd00",
  yellow: "#ffcb00",
  orange: "#ff9f00",
  red: "#ff613d",
  pink: "#ff4bda",
  purple: "#af51f5",
  toolbar: "#8f8f9d",
});

export const CONTAINER_TO_TAB_GROUP_COLOR = Object.freeze({
  blue: "blue",
  turquoise: "cyan",
  green: "green",
  yellow: "yellow",
  orange: "orange",
  red: "red",
  pink: "pink",
  purple: "purple",
  toolbar: "grey",
});

/**
 * Map a Firefox container color name to the nearest browser.tabGroups.Color.
 * @param {unknown} colorName
 * @returns {"blue" | "cyan" | "green" | "yellow" | "orange" | "red" | "pink" | "purple" | "grey"}
 */
export function mapContainerColorToTabGroupColor(colorName) {
  if (typeof colorName === "string") {
    const mapped = CONTAINER_TO_TAB_GROUP_COLOR[colorName.trim().toLowerCase()];
    if (mapped) {
      return mapped;
    }
  }
  return "grey";
}

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Validate a container's hex color code, falling back to Firefox's named palette.
 * @param {unknown} colorCode
 * @param {unknown} colorName
 * @returns {string | null}
 */
export function sanitizeColorCode(colorCode, colorName) {
  if (typeof colorCode === "string") {
    const trimmed = colorCode.trim();
    if (HEX_COLOR_RE.test(trimmed)) {
      return trimmed;
    }
  }

  if (typeof colorName === "string") {
    const fallback = FIREFOX_COLOR_FALLBACKS[colorName.trim().toLowerCase()];
    if (fallback) {
      return fallback;
    }
  }

  return null;
}

/**
 * Query Firefox contextualIdentities safely and append the transparent Default container after Firefox containers.
 * Returns { enabled: false, containers: [] } when containers are unavailable, disabled, or empty.
 * @param {{ query?: (details: object) => Promise<unknown> } | undefined} api
 * @returns {Promise<{ enabled: boolean, containers: Array<object> }>}
 */
export async function getAvailableContainers(api) {
  if (!api || typeof api.query !== "function") {
    return { enabled: false, containers: [] };
  }

  let identities;
  try {
    identities = await api.query({});
  } catch {
    return { enabled: false, containers: [] };
  }

  if (!Array.isArray(identities) || identities.length === 0) {
    return { enabled: false, containers: [] };
  }

  const defaultContainer = {
    cookieStoreId: DEFAULT_COOKIE_STORE_ID,
    name: "Default",
    color: "transparent",
    colorCode: null,
    icon: null,
    iconUrl: null,
    isDefault: true,
  };

  const mapped = identities.map((identity) => ({
    cookieStoreId: String(identity.cookieStoreId ?? ""),
    name: String(identity.name ?? ""),
    color: typeof identity.color === "string" ? identity.color : "toolbar",
    colorCode: sanitizeColorCode(identity.colorCode, identity.color),
    icon: typeof identity.icon === "string" ? identity.icon : null,
    iconUrl: typeof identity.iconUrl === "string" ? identity.iconUrl : null,
    isDefault: false,
  }));

  return {
    enabled: true,
    containers: [...mapped, defaultContainer],
  };
}

/**
 * Compute a non-mutating container reorder within the non-default items.
 * Keeps Default pinned at the end and returns moved: false for invalid or no-op moves.
 * @param {Array<object>} containers
 * @param {number} fromIndex
 * @param {number} toIndex
 * @returns {{
 *   containers: Array<object>,
 *   moved: boolean,
 *   fromIndex: number,
 *   toIndex: number,
 *   cookieStoreId: string | null,
 * }}
 */
export function reorderContainersList(containers, fromIndex, toIndex) {
  if (!Array.isArray(containers)) {
    return {
      containers: [],
      moved: false,
      fromIndex,
      toIndex,
      cookieStoreId: null,
    };
  }

  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= containers.length ||
    containers[fromIndex]?.isDefault
  ) {
    return {
      containers: containers.slice(),
      moved: false,
      fromIndex,
      toIndex,
      cookieStoreId: containers[fromIndex]?.cookieStoreId ?? null,
    };
  }

  const reorderableCount = containers.filter((c) => !c?.isDefault).length;
  const cookieStoreId = containers[fromIndex]?.cookieStoreId ?? null;
  if (reorderableCount < 2) {
    return {
      containers: containers.slice(),
      moved: false,
      fromIndex,
      toIndex: fromIndex,
      cookieStoreId,
    };
  }

  const clampedTo = Math.max(0, Math.min(toIndex, reorderableCount - 1));
  if (clampedTo === fromIndex) {
    return {
      containers: containers.slice(),
      moved: false,
      fromIndex,
      toIndex: clampedTo,
      cookieStoreId,
    };
  }

  const next = containers.slice();
  const [item] = next.splice(fromIndex, 1);
  next.splice(clampedTo, 0, item);

  return {
    containers: next,
    moved: true,
    fromIndex,
    toIndex: clampedTo,
    cookieStoreId: item?.cookieStoreId ?? null,
  };
}

/**
 * Persist a container's zero-based position via Firefox's contextualIdentities.move API.
 * @param {{ move?: (cookieStoreIds: string | string[], position: number) => Promise<void> } | undefined} api
 * @param {string} cookieStoreId
 * @param {number} targetIndex
 * @returns {Promise<{ ok: boolean, unsupported?: boolean }>}
 */
export async function moveContainerPosition(api, cookieStoreId, targetIndex) {
  if (!api || typeof api.move !== "function") {
    return { ok: false, unsupported: true };
  }

  if (
    typeof cookieStoreId !== "string" ||
    cookieStoreId.length === 0 ||
    cookieStoreId === DEFAULT_COOKIE_STORE_ID ||
    !Number.isInteger(targetIndex) ||
    targetIndex < 0
  ) {
    return { ok: false };
  }

  try {
    await api.move(cookieStoreId, targetIndex);
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
