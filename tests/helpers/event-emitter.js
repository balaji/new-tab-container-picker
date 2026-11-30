/**
 * Create a lightweight WebExtension-style event emitter for unit and integration tests.
 */
export function createEventEmitter() {
  const listeners = new Set();
  return {
    addListener(fn) {
      listeners.add(fn);
    },
    removeListener(fn) {
      listeners.delete(fn);
    },
    hasListener(fn) {
      return listeners.has(fn);
    },
    listenerCount() {
      return listeners.size;
    },
    async emit(...args) {
      const results = [];
      for (const fn of [...listeners]) {
        results.push(await fn(...args));
      }
      return results;
    },
  };
}
