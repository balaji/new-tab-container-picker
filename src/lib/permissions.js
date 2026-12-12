export const NEWTAB_OPTIONAL_PERMISSIONS = Object.freeze(["tabs", "sessions"]);

export const NEWTAB_INHERIT_OPTIONAL_PERMISSIONS = Object.freeze(["tabs"]);

export const EXTERNAL_LINK_OPTIONAL_PERMISSIONS = Object.freeze([
  "tabs",
  "sessions",
  "webRequest",
  "webRequestBlocking",
]);

export const EXTERNAL_LINK_REQUIRED_PERMISSIONS = Object.freeze([
  "tabs",
  "webRequest",
  "webRequestBlocking",
]);

export const EXTERNAL_LINK_REVOCABLE_PERMISSIONS = Object.freeze([
  "webRequest",
  "webRequestBlocking",
]);

export const EXTERNAL_LINK_REVOCABLE_WITH_INHERIT_PERMISSIONS = Object.freeze([
  "sessions",
  "webRequest",
  "webRequestBlocking",
]);

export const EXTERNAL_LINK_OPTIONAL_ORIGINS = Object.freeze([
  "http://*/*",
  "https://*/*",
]);

export const EXTERNAL_LINK_PERMISSION_QUERY = Object.freeze({
  permissions: EXTERNAL_LINK_REQUIRED_PERMISSIONS,
  origins: EXTERNAL_LINK_OPTIONAL_ORIGINS,
});

function buildPermissionQuery({ permissions, origins }) {
  const query = { permissions: [...permissions] };
  if (Array.isArray(origins) && origins.length > 0) {
    query.origins = [...origins];
  }
  return query;
}

/**
 * Safely check whether optional WebExtension permissions are currently granted.
 * @param {{ contains?: (query: object) => Promise<boolean> } | undefined} permissionsApi
 * @param {{ permissions: readonly string[], origins?: readonly string[] }} query
 * @param {{ fallback?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export async function hasPermissions(permissionsApi, query, { fallback = true } = {}) {
  if (typeof permissionsApi?.contains !== "function") {
    return fallback;
  }
  try {
    return Boolean(await permissionsApi.contains(buildPermissionQuery(query)));
  } catch {
    return fallback;
  }
}

/**
 * Request optional WebExtension permissions synchronously to preserve user gestures.
 * @param {{ request?: (query: object) => Promise<boolean> } | undefined} permissionsApi
 * @param {{ permissions: readonly string[], origins?: readonly string[] }} query
 * @returns {Promise<boolean>}
 */
export async function requestPermissions(permissionsApi, query) {
  if (typeof permissionsApi?.request !== "function") {
    return true;
  }
  // Invoke permissions.request synchronously before any await to preserve the user gesture.
  const pending = permissionsApi.request(buildPermissionQuery(query));
  try {
    return Boolean(await pending);
  } catch {
    return false;
  }
}

/**
 * Safely revoke optional WebExtension permissions.
 * @param {{ remove?: (query: object) => Promise<boolean> } | undefined} permissionsApi
 * @param {{ permissions: readonly string[], origins?: readonly string[] }} query
 * @returns {Promise<boolean>}
 */
export async function removePermissions(permissionsApi, query) {
  if (typeof permissionsApi?.remove !== "function") {
    return false;
  }
  try {
    await permissionsApi.remove(buildPermissionQuery(query));
    return true;
  } catch {
    return false;
  }
}
