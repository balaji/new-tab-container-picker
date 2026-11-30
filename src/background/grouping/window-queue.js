import { getAvailableContainers } from "../../lib/containers.js";

/**
 * Determine whether Firefox's native tabGroups + tabs APIs required for grouping are available.
 * @param {object} browserApi
 * @returns {boolean}
 */
export function isTabGroupsSupported(browserApi) {
  return (
    typeof browserApi?.tabGroups?.query === "function" &&
    typeof browserApi?.tabGroups?.update === "function" &&
    typeof browserApi?.tabGroups?.move === "function" &&
    typeof browserApi?.tabs?.group === "function" &&
    typeof browserApi?.tabs?.ungroup === "function" &&
    typeof browserApi?.tabs?.query === "function" &&
    typeof browserApi?.tabs?.move === "function"
  );
}

/**
 * Return true if `windowId` refers to an eligible non-incognito normal browser window.
 * @param {object} browserApi
 * @param {number} windowId
 * @returns {Promise<boolean>}
 */
export async function isNormalWindow(browserApi, windowId) {
  if (typeof browserApi?.windows?.get !== "function") {
    return true;
  }
  try {
    const win = await browserApi.windows.get(windowId);
    return Boolean(win && win.type === "normal" && win.incognito !== true);
  } catch {
    return false;
  }
}

/**
 * List IDs of all currently open non-incognito normal browser windows.
 * @param {object} browserApi
 * @param {number[]} fallbackIds
 * @returns {Promise<number[]>}
 */
export async function getNormalWindowIds(browserApi, fallbackIds) {
  if (typeof browserApi?.windows?.getAll !== "function") {
    return fallbackIds;
  }
  try {
    const windows = await browserApi.windows.getAll({
      windowTypes: ["normal"],
    });
    return windows
      .filter((w) => w && w.type === "normal" && w.incognito !== true)
      .map((w) => w.id);
  } catch {
    return [];
  }
}

/**
 * Query tabs in a window sorted by tab index.
 * @param {object} browserApi
 * @param {number} windowId
 * @returns {Promise<Array<object>>}
 */
export async function querySortedWindowTabs(browserApi, windowId) {
  const tabs = await browserApi.tabs.query({ windowId });
  return tabs.toSorted((a, b) => a.index - b.index);
}

/**
 * Query Firefox contextual identities in configured display order (excluding Default).
 * @param {object} browserApi
 * @returns {Promise<Array<object>>}
 */
export async function getOrderedContainers(browserApi) {
  const { enabled, containers } = await getAvailableContainers(
    browserApi?.contextualIdentities
  );
  if (!enabled) {
    return [];
  }
  return containers.filter((c) => !c.isDefault && c.cookieStoreId);
}

/**
 * Serializes asynchronous tab-group operations per window and tracks internal mutation depth
 * so self-triggered `tabs.onUpdated` events are ignored cleanly.
 */
export class WindowQueue {
  /** @type {Map<number, Promise<void>>} */
  #queues = new Map();
  /** @type {Map<number, number>} */
  #internalOpDepth = new Map();
  /** @type {(event: string, data?: Record<string, unknown>) => void} */
  #debugLog;

  /**
   * @param {(event: string, data?: Record<string, unknown>) => void} [debugLog]
   */
  constructor(debugLog = () => {}) {
    this.#debugLog = debugLog;
  }

  /**
   * Queue an async task for a specific window so concurrent events execute sequentially.
   * @param {number} windowId
   * @param {() => Promise<void>} task
   * @returns {Promise<void>}
   */
  enqueue(windowId, task) {
    if (typeof windowId !== "number") {
      return Promise.resolve();
    }
    const prev = this.#queues.get(windowId) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(task)
      .catch((error) => {
        this.#debugLog("grouper:error", { windowId, error: error?.message });
      });
    this.#queues.set(windowId, next);
    return next.finally(() => {
      if (this.#queues.get(windowId) === next) {
        this.#queues.delete(windowId);
      }
    });
  }

  /**
   * Execute `fn` while marking `windowId` as undergoing an extension-driven mutation.
   * @template T
   * @param {number} windowId
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async runInternalOp(windowId, fn) {
    const prev = this.#internalOpDepth.get(windowId) ?? 0;
    this.#internalOpDepth.set(windowId, prev + 1);
    try {
      return await fn();
    } finally {
      const current = this.#internalOpDepth.get(windowId) ?? 1;
      if (current <= 1) {
        this.#internalOpDepth.delete(windowId);
      } else {
        this.#internalOpDepth.set(windowId, current - 1);
      }
    }
  }

  /**
   * @param {number} windowId
   * @returns {boolean}
   */
  isInInternalOp(windowId) {
    return (this.#internalOpDepth.get(windowId) ?? 0) > 0;
  }

  /**
   * @param {number} windowId
   */
  deleteWindow(windowId) {
    this.#queues.delete(windowId);
    this.#internalOpDepth.delete(windowId);
  }

  clear() {
    this.#queues.clear();
    this.#internalOpDepth.clear();
  }
}
