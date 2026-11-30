import test from "node:test";
import assert from "node:assert/strict";
import { TtlMap, TtlSet } from "../src/lib/ttl-store.js";

test("TtlMap expires entries, resets timer on overwrite, and cancels timers on delete/clear", async () => {
  const expired = [];
  const map = new TtlMap(25);

  map.set("a", 1, 25, (k, v) => expired.push([k, v]));
  map.set("b", 2, 25, (k, v) => expired.push([k, v]));
  assert.equal(map.size, 2);
  assert.equal(map.get("a"), 1);

  map.delete("b");
  assert.equal(map.has("b"), false);

  // Overwrite "a" before expiration so the old callback never fires
  map.set("a", 10, 40, (k, v) => expired.push([k, v]));
  await new Promise((resolve) => setTimeout(resolve, 65));

  assert.equal(map.size, 0);
  assert.deepEqual(expired, [["a", 10]]);

  map.set("c", 3, 25, (k, v) => expired.push([k, v]));
  map.clear();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(expired, [["a", 10]]);
});

test("TtlSet stores, iterates, deletes, and expires entries cleanly", async () => {
  const expired = [];
  const set = new TtlSet(25);
  const obj = { id: 1 };

  set.add(obj, 25, (val) => expired.push(val));
  assert.equal(set.has(obj), true);
  assert.equal(set.size, 1);
  assert.deepEqual([...set], [obj]);

  await new Promise((resolve) => setTimeout(resolve, 45));
  assert.equal(set.has(obj), false);
  assert.equal(set.size, 0);
  assert.deepEqual(expired, [obj]);
});
