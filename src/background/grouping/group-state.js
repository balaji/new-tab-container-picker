import { isContainerCookieStoreId } from "../../lib/container-grouping.js";

export const SESSION_STORAGE_KEY = "_containerGrouperState";

/**
 * Encapsulates per-window managed container-group mappings, tab creation order,
 * and MV3 session-storage persistence/hydration.
 */
export class ContainerGroupState {
  /** @type {Map<number, Map<string, number>>} */
  #managedByWindow = new Map();
  /** @type {Map<number, number>} */
  #tabCreatedOrder = new Map();
  #nextCreatedSeq = 1;
  #sessionInitialized = false;
  #browserApi;

  /**
   * @param {object} browserApi
   */
  constructor(browserApi) {
    this.#browserApi = browserApi;
  }

  get tabCreatedOrder() {
    return this.#tabCreatedOrder;
  }

  get sessionInitialized() {
    return this.#sessionInitialized;
  }

  markSessionInitialized() {
    this.#sessionInitialized = true;
  }

  /**
   * Record a tab's creation sequence synchronously if not already tracked.
   * @param {{ id?: number } | null | undefined} tab
   */
  trackTabCreated(tab) {
    if (typeof tab?.id !== "number") {
      return;
    }
    if (!this.#tabCreatedOrder.has(tab.id)) {
      this.#tabCreatedOrder.set(tab.id, this.#nextCreatedSeq++);
    }
  }

  /**
   * Remove creation-order tracking for a closed tab.
   * @param {number} tabId
   */
  forgetTab(tabId) {
    if (typeof tabId === "number") {
      this.#tabCreatedOrder.delete(tabId);
    }
  }

  /**
   * Seed creation order for pre-existing tabs sorted deterministically by tab ID.
   * @param {Array<{ id?: number }>} tabs
   */
  seedTabCreationOrder(tabs) {
    if (!Array.isArray(tabs) || tabs.length === 0) {
      return;
    }
    const sortedById = tabs
      .filter((t) => typeof t?.id === "number" && !this.#tabCreatedOrder.has(t.id))
      .toSorted((a, b) => a.id - b.id);
    for (const tab of sortedById) {
      this.#tabCreatedOrder.set(tab.id, this.#nextCreatedSeq++);
    }
  }

  /**
   * @param {number} windowId
   * @returns {Map<string, number> | undefined}
   */
  getWindowMap(windowId) {
    return this.#managedByWindow.get(windowId);
  }

  /**
   * @param {number} windowId
   * @returns {Map<string, number>}
   */
  getOrCreateWindowMap(windowId) {
    let map = this.#managedByWindow.get(windowId);
    if (!map) {
      map = new Map();
      this.#managedByWindow.set(windowId, map);
    }
    return map;
  }

  /**
   * @returns {number[]}
   */
  getWindowIds() {
    return [...this.#managedByWindow.keys()];
  }

  /**
   * @returns {Array<[number, Map<string, number>]>}
   */
  getManagedEntries() {
    return [...this.#managedByWindow.entries()];
  }

  /**
   * @param {number} windowId
   */
  deleteWindow(windowId) {
    this.#managedByWindow.delete(windowId);
  }

  clearAllManaged() {
    this.#managedByWindow.clear();
  }

  /**
   * Remove managed entries whose groupId is no longer present in `liveGroupIds`.
   * @param {Map<string, number>} windowManaged
   * @param {Set<number>} liveGroupIds
   * @returns {boolean}
   */
  pruneWindowMap(windowManaged, liveGroupIds) {
    let changed = false;
    for (const [cookieStoreId, groupId] of [...windowManaged.entries()]) {
      if (!liveGroupIds.has(groupId)) {
        windowManaged.delete(cookieStoreId);
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Remove any container mapping pointing to `groupId` in `windowId`.
   * @param {number} windowId
   * @param {number} groupId
   * @returns {boolean}
   */
  removeGroupId(windowId, groupId) {
    const windowManaged = this.#managedByWindow.get(windowId);
    if (!windowManaged) {
      return false;
    }
    let removed = false;
    for (const [cookieStoreId, mappedId] of [...windowManaged.entries()]) {
      if (mappedId === groupId) {
        windowManaged.delete(cookieStoreId);
        removed = true;
      }
    }
    return removed;
  }

  /**
   * Remove stale container mappings across all windows when a container is deleted.
   * @param {string} cookieStoreId
   * @returns {boolean}
   */
  removeContainer(cookieStoreId) {
    let changed = false;
    for (const windowManaged of this.#managedByWindow.values()) {
      if (windowManaged.delete(cookieStoreId)) {
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Persist managed group mappings and tab creation order into session storage.
   */
  async persist() {
    const setSession = this.#browserApi?.storage?.session?.set;
    if (typeof setSession !== "function") {
      return;
    }

    const byWindow = Object.fromEntries(
      [...this.#managedByWindow.entries()]
        .filter(([, windowManaged]) => windowManaged.size > 0)
        .map(([windowId, windowManaged]) => [
          String(windowId),
          Object.fromEntries(windowManaged.entries()),
        ])
    );

    const createdOrder = Object.fromEntries(
      [...this.#tabCreatedOrder.entries()].map(([tabId, seq]) => [
        String(tabId),
        seq,
      ])
    );

    try {
      await setSession.call(this.#browserApi.storage.session, {
        [SESSION_STORAGE_KEY]: {
          sessionInitialized: true,
          byWindow,
          tabCreatedOrder: createdOrder,
          nextCreatedSeq: this.#nextCreatedSeq,
        },
      });
    } catch {
      // Ignore session storage errors
    }
  }

  /**
   * Load persisted grouper state from session storage if available.
   * @returns {Promise<Record<string, any> | null>}
   */
  async loadPersisted() {
    const getSession = this.#browserApi?.storage?.session?.get;
    if (typeof getSession !== "function") {
      return null;
    }
    try {
      const stored = await getSession.call(
        this.#browserApi.storage.session,
        SESSION_STORAGE_KEY
      );
      return stored?.[SESSION_STORAGE_KEY] ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Hydrate in-memory maps from a previously persisted session snapshot and reconcile with live tabs/groups.
   * @param {Record<string, any>} persisted
   * @param {{ isEnabled: boolean }} options
   * @returns {Promise<number[]>} Window IDs needing label refresh when enabled.
   */
  async hydrateFromPersisted(persisted, { isEnabled }) {
    this.#sessionInitialized = true;
    this.#managedByWindow.clear();
    this.#tabCreatedOrder.clear();

    const persistedOrder = persisted.tabCreatedOrder ?? {};
    let maxSeq =
      typeof persisted.nextCreatedSeq === "number" &&
      persisted.nextCreatedSeq > 0
        ? persisted.nextCreatedSeq
        : 1;

    for (const [tabKey, seq] of Object.entries(persistedOrder)) {
      const tabId = Number(tabKey);
      if (Number.isFinite(tabId) && typeof seq === "number") {
        this.#tabCreatedOrder.set(tabId, seq);
        if (seq >= maxSeq) {
          maxSeq = seq + 1;
        }
      }
    }
    this.#nextCreatedSeq = maxSeq;

    const byWindow = persisted.byWindow ?? {};
    for (const [winKey, entries] of Object.entries(byWindow)) {
      const windowId = Number(winKey);
      if (
        !Number.isFinite(windowId) ||
        !entries ||
        typeof entries !== "object"
      ) {
        continue;
      }
      const map = this.getOrCreateWindowMap(windowId);
      for (const [cookieStoreId, groupId] of Object.entries(entries)) {
        if (
          isContainerCookieStoreId(cookieStoreId) &&
          typeof groupId === "number"
        ) {
          map.set(cookieStoreId, groupId);
        }
      }
    }

    const liveTabs = await this.#browserApi.tabs.query({});
    const liveTabIdSet = new Set(liveTabs.map((t) => t.id));
    for (const tabId of [...this.#tabCreatedOrder.keys()]) {
      if (!liveTabIdSet.has(tabId)) {
        this.#tabCreatedOrder.delete(tabId);
      }
    }
    this.seedTabCreationOrder(liveTabs);

    if (!isEnabled) {
      return [];
    }

    const liveGroups = await this.#browserApi.tabGroups.query({});
    const groupedByWindow = Map.groupBy(liveGroups, (g) => g.windowId);
    for (const [windowId, windowManaged] of this.#managedByWindow.entries()) {
      const liveIds = new Set(
        (groupedByWindow.get(windowId) ?? []).map((g) => g.id)
      );
      this.pruneWindowMap(windowManaged, liveIds);
    }

    return this.getWindowIds();
  }

  /**
   * @returns {Record<number, Map<string, number>>}
   */
  getSnapshot() {
    const out = {};
    for (const [windowId, map] of this.#managedByWindow.entries()) {
      out[windowId] = new Map(map);
    }
    return out;
  }

  clear() {
    this.#managedByWindow.clear();
    this.#tabCreatedOrder.clear();
  }
}
