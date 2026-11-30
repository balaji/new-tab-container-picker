import assert from "node:assert/strict";
import test from "node:test";
import {
  createContainerIdentity,
  createDefaultContainer,
  DEFAULT_CONTAINER_COLORS,
  DEFAULT_CONTAINER_ICONS,
  DEFAULT_COOKIE_STORE_ID,
  getAvailableContainers,
  getSupportedContainerOptions,
  mapContainerColorToTabGroupColor,
  moveContainerPosition,
  removeContainerIdentity,
  reorderContainersList,
  sanitizeColorCode,
  updateContainerIdentity,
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

test("Firefox 153+ color aliases and createDefaultContainer work cleanly", () => {
  assert.equal(mapContainerColorToTabGroupColor("cyan"), "cyan");
  assert.equal(mapContainerColorToTabGroupColor("gray"), "grey");
  assert.equal(mapContainerColorToTabGroupColor("violet"), "purple");
  assert.equal(sanitizeColorCode(null, "cyan"), "#00c79a");
  assert.equal(sanitizeColorCode(null, "gray"), "#8f8f9d");
  assert.equal(sanitizeColorCode(null, "violet"), "#af51f5");

  assert.deepEqual(createDefaultContainer(), {
    cookieStoreId: DEFAULT_COOKIE_STORE_ID,
    name: "Default",
    color: "transparent",
    colorCode: null,
    icon: null,
    iconUrl: null,
    isDefault: true,
  });
});

test("getSupportedContainerOptions uses native Firefox APIs when present and falls back safely", async () => {
  assert.deepEqual(await getSupportedContainerOptions(undefined), {
    colors: DEFAULT_CONTAINER_COLORS,
    icons: DEFAULT_CONTAINER_ICONS,
  });

  const throwingApi = {
    async getSupportedColors() {
      throw new Error("disabled");
    },
    async getSupportedIcons() {
      return [];
    },
  };
  assert.deepEqual(await getSupportedContainerOptions(throwingApi), {
    colors: DEFAULT_CONTAINER_COLORS,
    icons: DEFAULT_CONTAINER_ICONS,
  });

  const nativeApi = {
    async getSupportedColors() {
      return [
        { color: "cyan", colorCode: "#00c79a" },
        { color: "gray", colorCode: "invalid" },
      ];
    },
    async getSupportedIcons() {
      return [
        { icon: "briefcase", iconUrl: "resource://usercontext-content/briefcase.svg" },
        { icon: "cart", iconUrl: "javascript:alert(1)" },
      ];
    },
  };
  const custom = await getSupportedContainerOptions(nativeApi);
  assert.deepEqual(custom.colors, [
    { color: "cyan", colorCode: "#00c79a", label: "Cyan" },
    { color: "gray", colorCode: "#8f8f9d", label: "Gray" },
  ]);
  assert.deepEqual(custom.icons, [
    {
      icon: "briefcase",
      iconUrl: "resource://usercontext-content/briefcase.svg",
      label: "Briefcase",
    },
    {
      icon: "cart",
      iconUrl: "resource://usercontext-content/cart.svg",
      label: "Cart",
    },
  ]);
});

test("createContainerIdentity, updateContainerIdentity, and removeContainerIdentity validate and wrap errors", async () => {
  assert.deepEqual(await createContainerIdentity(undefined, { name: "X" }), {
    ok: false,
    unsupported: true,
  });
  assert.deepEqual(await updateContainerIdentity(undefined, "c1", { name: "X" }), {
    ok: false,
    unsupported: true,
  });
  assert.deepEqual(await removeContainerIdentity(undefined, "c1"), {
    ok: false,
    unsupported: true,
  });

  const calls = [];
  const api = {
    async create(details) {
      calls.push(["create", details]);
      return {
        cookieStoreId: "firefox-container-9",
        name: details.name,
        color: details.color,
        colorCode: "#37adff",
        icon: details.icon,
        iconUrl: "resource://usercontext-content/briefcase.svg",
      };
    },
    async update(id, details) {
      calls.push(["update", id, details]);
      return {
        cookieStoreId: id,
        name: details.name,
        color: details.color,
        colorCode: "#ff9f00",
        icon: details.icon,
        iconUrl: "resource://usercontext-content/cart.svg",
      };
    },
    async remove(id) {
      calls.push(["remove", id]);
      return { cookieStoreId: id };
    },
  };

  assert.deepEqual(
    await createContainerIdentity(api, { name: "   ", color: "blue", icon: "cart" }),
    { ok: false }
  );
  assert.deepEqual(
    await updateContainerIdentity(api, DEFAULT_COOKIE_STORE_ID, {
      name: "Nope",
      color: "blue",
      icon: "cart",
    }),
    { ok: false }
  );
  assert.deepEqual(await removeContainerIdentity(api, DEFAULT_COOKIE_STORE_ID), {
    ok: false,
  });

  const created = await createContainerIdentity(api, {
    name: "  Research  ",
    color: "blue",
    icon: "briefcase",
  });
  assert.equal(created.ok, true);
  assert.equal(created.container.name, "Research");
  assert.equal(created.container.isDefault, false);

  const updated = await updateContainerIdentity(api, "firefox-container-9", {
    name: "  Reading  ",
    color: "orange",
    icon: "cart",
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.container.name, "Reading");

  assert.deepEqual(await removeContainerIdentity(api, "firefox-container-9"), {
    ok: true,
  });
  assert.deepEqual(calls, [
    ["create", { name: "Research", color: "blue", icon: "briefcase" }],
    [
      "update",
      "firefox-container-9",
      { name: "Reading", color: "orange", icon: "cart" },
    ],
    ["remove", "firefox-container-9"],
  ]);

  const throwingApi = {
    create: async () => {
      throw new Error("boom");
    },
    update: async () => {
      throw new Error("boom");
    },
    remove: async () => {
      throw new Error("boom");
    },
  };
  assert.deepEqual(
    await createContainerIdentity(throwingApi, {
      name: "A",
      color: "blue",
      icon: "cart",
    }),
    { ok: false }
  );
  assert.deepEqual(
    await updateContainerIdentity(throwingApi, "c1", {
      name: "A",
      color: "blue",
      icon: "cart",
    }),
    { ok: false }
  );
  assert.deepEqual(await removeContainerIdentity(throwingApi, "c1"), { ok: false });
});
