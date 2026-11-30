/**
 * Coalesce concurrent or re-entrant async executions into a single active run.
 * If invoked again while active, marks rerunRequested so the active loop can repeat.
 * @template T
 * @param {(context: { consumeRerun: () => boolean }) => Promise<T>} runLoop
 * @returns {() => Promise<T>}
 */
export function createSingleFlightRunner(runLoop) {
  let activeRun = null;
  let rerunRequested = false;

  const context = {
    consumeRerun() {
      const requested = rerunRequested;
      rerunRequested = false;
      return requested;
    },
  };

  return async function run() {
    if (activeRun) {
      rerunRequested = true;
      return activeRun;
    }

    activeRun = runLoop(context);
    try {
      return await activeRun;
    } finally {
      activeRun = null;
      rerunRequested = false;
    }
  };
}

/**
 * Create a single-flight initialization latch that runs `fn` once until it succeeds.
 * Concurrent callers share the in-flight promise; if `fn` rejects, future callers may retry.
 * @param {() => Promise<void>} fn
 * @returns {{ ensure: () => Promise<void>, isReady: () => boolean }}
 */
export function createOnceLatch(fn) {
  let ready = false;
  let pending = null;

  async function ensure() {
    if (ready) {
      return;
    }
    if (!pending) {
      pending = (async () => {
        await fn();
        ready = true;
      })();
    }
    try {
      await pending;
    } finally {
      pending = null;
    }
  }

  return {
    ensure,
    isReady: () => ready,
  };
}

/**
 * Track DOM and WebExtension event listeners for symmetrical teardown on destroy().
 */
export function createListenerRegistry() {
  const removers = [];

  return {
    /**
     * Register a DOM `addEventListener` listener and record its remover.
     * @param {EventTarget | object | null | undefined} target
     * @param {string} type
     * @param {Function} handler
     * @param {boolean | AddEventListenerOptions} [options]
     */
    addDom(target, type, handler, options) {
      if (!target || typeof target.addEventListener !== "function") {
        return;
      }
      target.addEventListener(type, handler, options);
      removers.push(() => {
        target.removeEventListener?.(type, handler, options);
      });
    },

    /**
     * Register a WebExtension `addListener` callback and record its remover.
     * @param {{ addListener?: Function, removeListener?: Function } | null | undefined} eventTarget
     * @param {Function} handler
     * @param {...unknown} extraArgs
     */
    addEvent(eventTarget, handler, ...extraArgs) {
      if (!eventTarget || typeof eventTarget.addListener !== "function") {
        return;
      }
      eventTarget.addListener(handler, ...extraArgs);
      removers.push(() => {
        eventTarget.removeListener?.(handler);
      });
    },

    /**
     * Remove all registered listeners in reverse registration order.
     */
    clear() {
      while (removers.length > 0) {
        const remove = removers.pop();
        remove();
      }
    },
  };
}
