import assert from "node:assert/strict";
import test from "node:test";
import {
  createListenerRegistry,
  createOnceLatch,
  createSingleFlightRunner,
} from "../src/lib/async.js";

test("createSingleFlightRunner coalesces concurrent calls and reruns when requested", async () => {
  let runs = 0;
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  const runner = createSingleFlightRunner(async ({ consumeRerun }) => {
    do {
      consumeRerun();
      runs += 1;
      if (runs === 1) {
        await firstGate;
      }
    } while (consumeRerun());
    return runs;
  });

  const p1 = runner();
  const p2 = runner();
  releaseFirst();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, 2);
  assert.equal(r2, 2);
  assert.equal(runs, 2);
});

test("createOnceLatch runs once on success and allows retry after rejection", async () => {
  let attempts = 0;
  let shouldFail = true;

  const latch = createOnceLatch(async () => {
    attempts += 1;
    if (shouldFail) {
      throw new Error("boom");
    }
  });

  await assert.rejects(() => latch.ensure(), /boom/);
  assert.equal(latch.isReady(), false);

  shouldFail = false;
  await Promise.all([latch.ensure(), latch.ensure()]);
  assert.equal(latch.isReady(), true);
  assert.equal(attempts, 2);

  await latch.ensure();
  assert.equal(attempts, 2);
});

test("createListenerRegistry removes both DOM and WebExtension listeners on clear", () => {
  const registry = createListenerRegistry();
  const domListeners = new Map();
  const domTarget = {
    addEventListener(type, fn) {
      domListeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (domListeners.get(type) === fn) {
        domListeners.delete(type);
      }
    },
  };

  const eventListeners = new Set();
  const eventTarget = {
    addListener(fn) {
      eventListeners.add(fn);
    },
    removeListener(fn) {
      eventListeners.delete(fn);
    },
  };

  registry.addDom(domTarget, "click", () => {});
  registry.addEvent(eventTarget, () => {});
  assert.equal(domListeners.size, 1);
  assert.equal(eventListeners.size, 1);

  registry.clear();
  assert.equal(domListeners.size, 0);
  assert.equal(eventListeners.size, 0);
});
