import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_COOKIE_STORE_ID,
  getAvailableContainers,
  mapContainerColorToTabGroupColor,
  moveContainerPosition,
  reorderContainersList,
  sanitizeColorCode,
} from "../src/lib/containers.js";

test("mapContainerColorToTabGroupColor maps all Firefox container colors to tabGroups colors", () => {
  assert.equal(mapContainerColorToTabGroupColor("blue"), "blue");
  assert.equal(mapContainerColorToTabGroupColor("turquoise"), "cyan");
  assert.equal(mapContainerColorToTabGroupColor("green"), "green");
  assert.equal(mapContainerColorToTabGroupColor("yellow"), "yellow");
  assert.equal(mapContainerColorToTabGroupColor("orange"), "orange");
  assert.equal(mapContainerColorToTabGroupColor("red"), "red");
  assert.equal(mapContainerColorToTabGroupColor("pink"), "pink");
  assert.equal(mapContainerColorToTabGroupColor("purple"), "purple");
  assert.equal(mapContainerColorToTabGroupColor("toolbar"), "grey");
  assert.equal(mapContainerColorToTabGroupColor("  TURQUOISE "), "cyan");
  assert.equal(mapContainerColorToTabGroupColor("unknown"), "grey");
  assert.equal(mapContainerColorToTabGroupColor(null), "grey");
});

test("sanitizeColorCode keeps valid hex colors and falls back to Firefox palette", () => {
  assert.equal(sanitizeColorCode("#37adff", "blue"), "#37adff");
  assert.equal(sanitizeColorCode("  #FF9F00 ", "orange"), "#FF9F00");
  assert.equal(sanitizeColorCode("javascript:alert(1)", "orange"), "#ff9f00");
  assert.equal(sanitizeColorCode("red;background:url(x)", "purple"), "#af51f5");
  assert.equal(sanitizeColorCode(null, "unknown"), null);
});

test("getAvailableContainers returns disabled when API is missing or throws", async () => {
  assert.deepEqual(await getAvailableContainers(undefined), {
    enabled: false,
    containers: [],
  });

  const rejectingApi = {
    async query() {
      throw new Error("Contextual identities are disabled");
    },
  };
  assert.deepEqual(await getAvailableContainers(rejectingApi), {
    enabled: false,
    containers: [],
  });
});

test("getAvailableContainers handles legacy false return and empty identity list", async () => {
  const legacyFalseApi = {
    async query() {
      return false;
    },
  };
  assert.deepEqual(await getAvailableContainers(legacyFalseApi), {
    enabled: false,
    containers: [],
  });

  const emptyApi = {
    async query() {
      return [];
    },
  };
  assert.deepEqual(await getAvailableContainers(emptyApi), {
    enabled: false,
    containers: [],
  });
});

test("getAvailableContainers appends transparent Default after Firefox containers", async () => {
  const api = {
    async query(filter) {
      assert.deepEqual(filter, {});
      return [
        {
          cookieStoreId: "firefox-container-1",
          name: "Personal",
          color: "blue",
          colorCode: "#37adff",
          icon: "fingerprint",
          iconUrl: "resource://usercontext-content/fingerprint.svg",
        },
        {
          cookieStoreId: "firefox-container-2",
          name: "Work",
          color: "orange",
          colorCode: "#ff9f00",
          icon: "briefcase",
          iconUrl: "resource://usercontext-content/briefcase.svg",
        },
      ];
    },
  };

  const result = await getAvailableContainers(api);
  assert.equal(result.enabled, true);
  assert.equal(result.containers.length, 3);

  assert.deepEqual(result.containers[0], {
    cookieStoreId: "firefox-container-1",
    name: "Personal",
    color: "blue",
    colorCode: "#37adff",
    icon: "fingerprint",
    iconUrl: "resource://usercontext-content/fingerprint.svg",
    isDefault: false,
  });

  assert.equal(result.containers[1].name, "Work");
  assert.equal(result.containers[1].colorCode, "#ff9f00");

  assert.deepEqual(result.containers[2], {
    cookieStoreId: DEFAULT_COOKIE_STORE_ID,
    name: "Default",
    color: "transparent",
    colorCode: null,
    icon: null,
    iconUrl: null,
    isDefault: true,
  });
});

test("reorderContainersList reorders non-default containers without mutating input and keeps Default pinned", () => {
  const original = [
    { cookieStoreId: "c1", name: "Personal", isDefault: false },
    { cookieStoreId: "c2", name: "Play", isDefault: false },
    { cookieStoreId: "c3", name: "Work", isDefault: false },
    { cookieStoreId: DEFAULT_COOKIE_STORE_ID, name: "Default", isDefault: true },
  ];

  const down = reorderContainersList(original, 0, 2);
  assert.equal(down.moved, true);
  assert.equal(down.cookieStoreId, "c1");
  assert.equal(down.toIndex, 2);
  assert.deepEqual(
    down.containers.map((c) => c.cookieStoreId),
    ["c2", "c3", "c1", DEFAULT_COOKIE_STORE_ID]
  );
  assert.deepEqual(
    original.map((c) => c.cookieStoreId),
    ["c1", "c2", "c3", DEFAULT_COOKIE_STORE_ID]
  );

  // Clamps target past Default back to last non-default slot
  const clamped = reorderContainersList(original, 0, 99);
  assert.equal(clamped.moved, true);
  assert.equal(clamped.toIndex, 2);
  assert.deepEqual(
    clamped.containers.map((c) => c.cookieStoreId),
    ["c2", "c3", "c1", DEFAULT_COOKIE_STORE_ID]
  );

  // Rejects moving Default, no-op moves, and <2 non-default containers
  assert.equal(reorderContainersList(original, 3, 0).moved, false);
  assert.equal(reorderContainersList(original, 1, 1).moved, false);
  assert.equal(reorderContainersList([original[0], original[3]], 0, 1).moved, false);
  assert.equal(reorderContainersList(null, 0, 1).moved, false);
});

test("moveContainerPosition validates arguments, handles unsupported APIs, and wraps move errors", async () => {
  assert.deepEqual(await moveContainerPosition(undefined, "c1", 0), {
    ok: false,
    unsupported: true,
  });
  assert.deepEqual(
    await moveContainerPosition({ move: async () => {} }, DEFAULT_COOKIE_STORE_ID, 0),
    { ok: false }
  );
  assert.deepEqual(await moveContainerPosition({ move: async () => {} }, "c1", -1), {
    ok: false,
  });

  const calls = [];
  const okApi = {
    async move(id, pos) {
      calls.push([id, pos]);
    },
  };
  assert.deepEqual(await moveContainerPosition(okApi, "c1", 2), { ok: true });
  assert.deepEqual(calls, [["c1", 2]]);

  const failApi = {
    async move() {
      throw new Error("boom");
    },
  };
  assert.deepEqual(await moveContainerPosition(failApi, "c1", 1), { ok: false });
});
