/**
 * Map whose entries automatically expire after a TTL and clean up timers on delete/clear.
 * @template K, V
 */
export class TtlMap {
  /** @type {Map<K, { value: V, timerId: ReturnType<typeof setTimeout> | null }>} */
  #entries = new Map();
  /** @type {number} */
  #defaultTtlMs;

  /**
   * @param {number} [defaultTtlMs]
   */
  constructor(defaultTtlMs = 0) {
    this.#defaultTtlMs = defaultTtlMs;
  }

  get size() {
    return this.#entries.size;
  }

  /**
   * @param {K} key
   * @returns {boolean}
   */
  has(key) {
    return this.#entries.has(key);
  }

  /**
   * @param {K} key
   * @returns {V | undefined}
   */
  get(key) {
    return this.#entries.get(key)?.value;
  }

  /**
   * @returns {IterableIterator<K>}
   */
  keys() {
    return this.#entries.keys();
  }

  /**
   * Store a key-value pair and schedule expiration after `ttlMs`.
   * Replaces any previous timer for `key`.
   * @param {K} key
   * @param {V} value
   * @param {number} [ttlMs]
   * @param {(key: K, value: V) => void} [onExpire]
   */
  set(key, value, ttlMs = this.#defaultTtlMs, onExpire = undefined) {
    this.delete(key);
    let timerId = null;
    if (Number.isFinite(ttlMs) && ttlMs >= 0) {
      timerId = setTimeout(() => {
        if (!this.#entries.has(key)) {
          return;
        }
        this.#entries.delete(key);
        onExpire?.(key, value);
      }, ttlMs);
    }
    this.#entries.set(key, { value, timerId });
  }

  /**
   * Delete an entry and cancel its pending expiration timer.
   * @param {K} key
   * @returns {boolean}
   */
  delete(key) {
    const entry = this.#entries.get(key);
    if (!entry) {
      return false;
    }
    if (entry.timerId !== null) {
      clearTimeout(entry.timerId);
    }
    return this.#entries.delete(key);
  }

  /**
   * Cancel all expiration timers and remove every entry.
   */
  clear() {
    for (const entry of this.#entries.values()) {
      if (entry.timerId !== null) {
        clearTimeout(entry.timerId);
      }
    }
    this.#entries.clear();
  }
}

/**
 * Set whose entries automatically expire after a TTL and clean up timers on delete/clear.
 * @template T
 */
export class TtlSet {
  /** @type {TtlMap<T, T>} */
  #store;

  /**
   * @param {number} [defaultTtlMs]
   */
  constructor(defaultTtlMs = 0) {
    this.#store = new TtlMap(defaultTtlMs);
  }

  get size() {
    return this.#store.size;
  }

  /**
   * @param {T} value
   * @returns {boolean}
   */
  has(value) {
    return this.#store.has(value);
  }

  /**
   * @param {T} value
   * @param {number} [ttlMs]
   * @param {(value: T) => void} [onExpire]
   */
  add(value, ttlMs = undefined, onExpire = undefined) {
    this.#store.set(
      value,
      value,
      ttlMs,
      onExpire ? (expiredValue) => onExpire(expiredValue) : undefined
    );
  }

  /**
   * @param {T} value
   * @returns {boolean}
   */
  delete(value) {
    return this.#store.delete(value);
  }

  clear() {
    this.#store.clear();
  }

  /**
   * @returns {IterableIterator<T>}
   */
  [Symbol.iterator]() {
    return this.#store.keys();
  }
}
