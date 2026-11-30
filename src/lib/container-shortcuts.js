export const ELIGIBLE_SHORTCUT_CHAR_RE = /^[\p{L}\p{N}]$/u;
export const COMBINING_MARK_START_RE = /^\p{M}/u;

const FORBIDDEN_MAP_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Normalize a candidate single-character container shortcut (letter or digit).
 * Returns lowercase single code-unit character, or null if invalid.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeContainerShortcutChar(raw) {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !ELIGIBLE_SHORTCUT_CHAR_RE.test(trimmed)) {
    return null;
  }
  const lower = trimmed.toLowerCase();
  if (lower.length !== 1 || !ELIGIBLE_SHORTCUT_CHAR_RE.test(lower)) {
    return null;
  }
  return lower;
}

/**
 * Normalize a persisted { cookieStoreId -> shortcutChar } map, rejecting invalid
 * keys/characters and ensuring each normalized shortcut character is unique.
 * @param {unknown} raw
 * @returns {Record<string, string>}
 */
export function normalizeContainerShortcutsMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const normalized = {};
  const usedChars = new Set();

  for (const [key, value] of Object.entries(raw)) {
    if (typeof key !== "string" || key.length === 0 || FORBIDDEN_MAP_KEYS.has(key)) {
      continue;
    }
    const ch = normalizeContainerShortcutChar(value);
    if (!ch || usedChars.has(ch)) {
      continue;
    }
    usedChars.add(ch);
    normalized[key] = ch;
  }

  return normalized;
}

/**
 * Shallow value equality check for two container shortcut maps.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function areContainerShortcutsEqual(a, b) {
  const left = a && typeof a === "object" && !Array.isArray(a) ? a : {};
  const right = b && typeof b === "object" && !Array.isArray(b) ? b : {};
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    if (!Object.hasOwn(right, key) || left[key] !== right[key]) {
      return false;
    }
  }
  return true;
}

/**
 * Keep only valid custom shortcut entries whose container still exists.
 * @param {unknown} customShortcuts
 * @param {Array<{ cookieStoreId?: string }>} containers
 * @returns {Record<string, string>}
 */
export function pruneContainerShortcuts(customShortcuts, containers) {
  const validIds = new Set(
    (Array.isArray(containers) ? containers : [])
      .map((c) => c?.cookieStoreId)
      .filter((id) => typeof id === "string" && id.length > 0)
  );
  const normalized = normalizeContainerShortcutsMap(customShortcuts);
  const pruned = {};
  for (const [id, ch] of Object.entries(normalized)) {
    if (validIds.has(id)) {
      pruned[id] = ch;
    }
  }
  return pruned;
}

function readRawCustomShortcut(customShortcuts, cookieStoreId) {
  if (!customShortcuts || typeof customShortcuts !== "object") {
    return null;
  }
  if (customShortcuts instanceof Map) {
    return customShortcuts.get(cookieStoreId) ?? null;
  }
  return Object.hasOwn(customShortcuts, cookieStoreId)
    ? customShortcuts[cookieStoreId]
    : null;
}

/**
 * Resolve final shortcut characters per container by applying custom overrides first
 * and filling remaining containers with the first unclaimed unique name character.
 * @param {Array<{ cookieStoreId?: string, name?: string }>} containers
 * @param {Record<string, string> | Map<string, string> | null} [customShortcuts]
 * @returns {{
 *   merged: Map<string, string>,
 *   custom: Map<string, string>,
 *   auto: Map<string, string>,
 * }}
 */
export function resolveContainerShortcuts(containers, customShortcuts = null) {
  const merged = new Map();
  const custom = new Map();
  const auto = new Map();

  if (!Array.isArray(containers) || containers.length === 0) {
    return { merged, custom, auto };
  }

  const claimedChars = new Set();

  for (const item of containers) {
    const key = item?.cookieStoreId;
    if (typeof key !== "string" || key.length === 0) {
      continue;
    }
    const ch = normalizeContainerShortcutChar(
      readRawCustomShortcut(customShortcuts, key)
    );
    if (ch && !claimedChars.has(ch)) {
      claimedChars.add(ch);
      custom.set(key, ch);
      merged.set(key, ch);
    }
  }

  const containerCounts = new Map();
  for (const item of containers) {
    const nameLower = String(item?.name ?? "").toLowerCase();
    const seen = new Set();
    for (const ch of nameLower) {
      seen.add(ch);
    }
    for (const ch of seen) {
      containerCounts.set(ch, (containerCounts.get(ch) ?? 0) + 1);
    }
  }

  for (const item of containers) {
    const key = item?.cookieStoreId;
    if (typeof key !== "string" || key.length === 0 || custom.has(key)) {
      continue;
    }
    const name = String(item?.name ?? "");
    let offset = 0;
    for (const ch of name) {
      const len = ch.length;
      if (
        ELIGIBLE_SHORTCUT_CHAR_RE.test(ch) &&
        !COMBINING_MARK_START_RE.test(name.slice(offset + len))
      ) {
        const lower = ch.toLowerCase();
        if (
          lower.length === 1 &&
          containerCounts.get(lower) === 1 &&
          !claimedChars.has(lower)
        ) {
          claimedChars.add(lower);
          auto.set(key, lower);
          merged.set(key, lower);
          break;
        }
      }
      offset += len;
    }
  }

  return { merged, custom, auto };
}

/**
 * Find the container whose active custom shortcut matches a single-character query.
 * @param {Array<{ cookieStoreId?: string }>} containers
 * @param {string} query
 * @param {Record<string, string> | Map<string, string> | null} customShortcuts
 * @returns {object | null}
 */
export function findCustomShortcutMatch(containers, query, customShortcuts) {
  const normalized = typeof query === "string" ? query.trim().toLowerCase() : "";
  if (normalized.length !== 1 || !Array.isArray(containers) || !customShortcuts) {
    return null;
  }

  const { custom } = resolveContainerShortcuts(containers, customShortcuts);
  if (custom.size === 0) {
    return null;
  }

  for (const item of containers) {
    const key = item?.cookieStoreId;
    if (typeof key === "string" && custom.get(key) === normalized) {
      return item;
    }
  }
  return null;
}

/**
 * Validate a user-entered shortcut key for a container form.
 * Blank input clears the override back to Automatic.
 * @param {unknown} rawInput
 * @param {{
 *   containers?: Array<{ cookieStoreId?: string, name?: string }>,
 *   customShortcuts?: Record<string, string> | Map<string, string> | null,
 *   excludeCookieStoreId?: string | null,
 * }} [options]
 * @returns {{ valid: boolean, char?: string | null, error?: string }}
 */
export function validateContainerShortcutInput(
  rawInput,
  { containers = [], customShortcuts = null, excludeCookieStoreId = null } = {}
) {
  if (typeof rawInput !== "string" || rawInput.trim().length === 0) {
    return { valid: true, char: null };
  }

  const char = normalizeContainerShortcutChar(rawInput);
  if (!char) {
    return { valid: false, error: "Enter a single letter or digit." };
  }

  const { custom } = resolveContainerShortcuts(containers, customShortcuts);
  for (const item of containers) {
    const key = item?.cookieStoreId;
    if (
      typeof key === "string" &&
      key !== excludeCookieStoreId &&
      custom.get(key) === char
    ) {
      const ownerName = String(item?.name ?? "").trim() || "another container";
      return {
        valid: false,
        error: `\u201C${char}\u201D is already assigned to ${ownerName}.`,
      };
    }
  }

  return { valid: true, char };
}
