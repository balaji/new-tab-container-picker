export const DEFAULT_COOKIE_STORE_ID = "firefox-default";

export const SAFE_CONTAINER_ICON_URL_RE =
  /^resource:\/\/usercontext-content\/[a-z0-9_-]+\.svg$/i;

const VALID_ICON_NAME_RE = /^[a-z0-9_-]+$/i;

export const FIREFOX_COLOR_FALLBACKS = Object.freeze({
  blue: "#37adff",
  turquoise: "#00c79a",
  cyan: "#00c79a",
  green: "#51cd00",
  yellow: "#ffcb00",
  orange: "#ff9f00",
  red: "#ff613d",
  pink: "#ff4bda",
  purple: "#af51f5",
  violet: "#af51f5",
  toolbar: "#8f8f9d",
  gray: "#8f8f9d",
});

export const CONTAINER_TO_TAB_GROUP_COLOR = Object.freeze({
  blue: "blue",
  turquoise: "cyan",
  cyan: "cyan",
  green: "green",
  yellow: "yellow",
  orange: "orange",
  red: "red",
  pink: "pink",
  purple: "purple",
  violet: "purple",
  toolbar: "grey",
  gray: "grey",
});

export const DEFAULT_CONTAINER_COLORS = Object.freeze([
  { color: "blue", colorCode: "#37adff", label: "Blue" },
  { color: "turquoise", colorCode: "#00c79a", label: "Turquoise" },
  { color: "green", colorCode: "#51cd00", label: "Green" },
  { color: "yellow", colorCode: "#ffcb00", label: "Yellow" },
  { color: "orange", colorCode: "#ff9f00", label: "Orange" },
  { color: "red", colorCode: "#ff613d", label: "Red" },
  { color: "pink", colorCode: "#ff4bda", label: "Pink" },
  { color: "purple", colorCode: "#af51f5", label: "Purple" },
  { color: "toolbar", colorCode: "#8f8f9d", label: "Gray" },
]);

const ICON_LABELS = Object.freeze({
  fingerprint: "Fingerprint",
  briefcase: "Briefcase",
  dollar: "Dollar",
  cart: "Cart",
  circle: "Circle",
  gift: "Gift",
  vacation: "Vacation",
  food: "Food",
  fruit: "Fruit",
  pet: "Pet",
  tree: "Tree",
  chill: "Chill",
  fence: "Fence",
});

export const DEFAULT_CONTAINER_ICONS = Object.freeze(
  Object.entries(ICON_LABELS).map(([icon, label]) => ({
    icon,
    iconUrl: `resource://usercontext-content/${icon}.svg`,
    label,
  }))
);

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

function formatOptionLabel(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    return "";
  }
  const normalized = value.trim();
  if (normalized.toLowerCase() === "toolbar") {
    return "Gray";
  }
  if (ICON_LABELS[normalized]) {
    return ICON_LABELS[normalized];
  }
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function buildSafeIconUrl(iconUrl, iconName) {
  if (typeof iconUrl === "string" && SAFE_CONTAINER_ICON_URL_RE.test(iconUrl.trim())) {
    return iconUrl.trim();
  }
  if (typeof iconName === "string" && VALID_ICON_NAME_RE.test(iconName.trim())) {
    return `resource://usercontext-content/${iconName.trim()}.svg`;
  }
  return null;
}

/**
 * Create the standard transparent Default container entry.
 * @returns {object}
 */
export function createDefaultContainer() {
  return {
    cookieStoreId: DEFAULT_COOKIE_STORE_ID,
    name: "Default",
    color: "transparent",
    colorCode: null,
    icon: null,
    iconUrl: null,
    isDefault: true,
  };
}

/**
 * Normalize a raw Firefox ContextualIdentity object into picker container shape.
 * @param {object} identity
 * @returns {object}
 */
export function mapContextualIdentity(identity) {
  return {
    cookieStoreId: String(identity?.cookieStoreId ?? ""),
    name: String(identity?.name ?? ""),
    color: typeof identity?.color === "string" ? identity.color : "toolbar",
    colorCode: sanitizeColorCode(identity?.colorCode, identity?.color),
    icon: typeof identity?.icon === "string" ? identity.icon : null,
    iconUrl: typeof identity?.iconUrl === "string" ? identity.iconUrl : null,
    isDefault: false,
  };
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

  return {
    enabled: true,
    containers: [...identities.map(mapContextualIdentity), createDefaultContainer()],
  };
}

/**
 * Query supported container colors and icons, falling back to static Firefox defaults.
 * @param {{
 *   getSupportedColors?: () => Promise<unknown>,
 *   getSupportedIcons?: () => Promise<unknown>,
 * } | undefined} api
 * @returns {Promise<{
 *   colors: ReadonlyArray<{ color: string, colorCode: string, label: string }>,
 *   icons: ReadonlyArray<{ icon: string, iconUrl: string | null, label: string }>,
 * }>}
 */
export async function getSupportedContainerOptions(api) {
  let colors = DEFAULT_CONTAINER_COLORS;
  if (typeof api?.getSupportedColors === "function") {
    try {
      const rawColors = await api.getSupportedColors();
      if (Array.isArray(rawColors) && rawColors.length > 0) {
        const mapped = rawColors
          .filter(
            (entry) => typeof entry?.color === "string" && entry.color.trim().length > 0
          )
          .map((entry) => {
            const color = entry.color.trim();
            return {
              color,
              colorCode: sanitizeColorCode(entry.colorCode, color) ?? "#8f8f9d",
              label: formatOptionLabel(color),
            };
          });
        if (mapped.length > 0) {
          colors = mapped;
        }
      }
    } catch {
      // Fallback to DEFAULT_CONTAINER_COLORS
    }
  }

  let icons = DEFAULT_CONTAINER_ICONS;
  if (typeof api?.getSupportedIcons === "function") {
    try {
      const rawIcons = await api.getSupportedIcons();
      if (Array.isArray(rawIcons) && rawIcons.length > 0) {
        const mapped = rawIcons
          .filter(
            (entry) => typeof entry?.icon === "string" && entry.icon.trim().length > 0
          )
          .map((entry) => {
            const icon = entry.icon.trim();
            return {
              icon,
              iconUrl: buildSafeIconUrl(entry.iconUrl, icon),
              label: formatOptionLabel(icon),
            };
          });
        if (mapped.length > 0) {
          icons = mapped;
        }
      }
    } catch {
      // Fallback to DEFAULT_CONTAINER_ICONS
    }
  }

  return { colors, icons };
}

function parseIdentityDetails(details) {
  const name = typeof details?.name === "string" ? details.name.trim() : "";
  const color = typeof details?.color === "string" ? details.color.trim() : "";
  const icon = typeof details?.icon === "string" ? details.icon.trim() : "";
  if (!name || !color || !icon) {
    return null;
  }
  return { name, color, icon };
}

/**
 * Create a new container via Firefox's contextualIdentities.create API.
 * @param {{ create?: (details: object) => Promise<object> } | undefined} api
 * @param {{ name?: string, color?: string, icon?: string }} details
 * @returns {Promise<{ ok: boolean, unsupported?: boolean, container?: object }>}
 */
export async function createContainerIdentity(api, details) {
  if (!api || typeof api.create !== "function") {
    return { ok: false, unsupported: true };
  }

  const parsed = parseIdentityDetails(details);
  if (!parsed) {
    return { ok: false };
  }

  try {
    const created = await api.create(parsed);
    if (!created || typeof created !== "object") {
      return { ok: false };
    }
    return { ok: true, container: mapContextualIdentity(created) };
  } catch {
    return { ok: false };
  }
}

/**
 * Update an existing container via Firefox's contextualIdentities.update API.
 * @param {{ update?: (cookieStoreId: string, details: object) => Promise<object> } | undefined} api
 * @param {string} cookieStoreId
 * @param {{ name?: string, color?: string, icon?: string }} details
 * @returns {Promise<{ ok: boolean, unsupported?: boolean, container?: object }>}
 */
export async function updateContainerIdentity(api, cookieStoreId, details) {
  if (!api || typeof api.update !== "function") {
    return { ok: false, unsupported: true };
  }

  const parsed = parseIdentityDetails(details);
  if (
    typeof cookieStoreId !== "string" ||
    cookieStoreId.length === 0 ||
    cookieStoreId === DEFAULT_COOKIE_STORE_ID ||
    !parsed
  ) {
    return { ok: false };
  }

  try {
    const updated = await api.update(cookieStoreId, parsed);
    if (!updated || typeof updated !== "object") {
      return { ok: false };
    }
    return { ok: true, container: mapContextualIdentity(updated) };
  } catch {
    return { ok: false };
  }
}

/**
 * Remove an existing container via Firefox's contextualIdentities.remove API.
 * @param {{ remove?: (cookieStoreId: string) => Promise<object> } | undefined} api
 * @param {string} cookieStoreId
 * @returns {Promise<{ ok: boolean, unsupported?: boolean }>}
 */
export async function removeContainerIdentity(api, cookieStoreId) {
  if (!api || typeof api.remove !== "function") {
    return { ok: false, unsupported: true };
  }

  if (
    typeof cookieStoreId !== "string" ||
    cookieStoreId.length === 0 ||
    cookieStoreId === DEFAULT_COOKIE_STORE_ID
  ) {
    return { ok: false };
  }

  try {
    await api.remove(cookieStoreId);
    return { ok: true };
  } catch {
    return { ok: false };
  }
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
