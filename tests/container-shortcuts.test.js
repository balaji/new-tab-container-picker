import assert from "node:assert/strict";
import test from "node:test";
import {
  areContainerShortcutsEqual,
  findCustomShortcutMatch,
  normalizeContainerShortcutChar,
  normalizeContainerShortcutsMap,
  pruneContainerShortcuts,
  resolveContainerShortcuts,
  validateContainerShortcutInput,
} from "../src/lib/container-shortcuts.js";

const TECH_SET = [
  { cookieStoreId: "work", name: "Work" },
  { cookieStoreId: "tech", name: "Tech" },
  { cookieStoreId: "hobby", name: "Hobby" },
  { cookieStoreId: "social", name: "Social" },
  { cookieStoreId: "firefox-default", name: "Default", isDefault: true },
];

test("normalizeContainerShortcutChar normalizes letters/digits and rejects invalid inputs", () => {
  assert.equal(normalizeContainerShortcutChar("X"), "x");
  assert.equal(normalizeContainerShortcutChar("  7 "), "7");
  assert.equal(normalizeContainerShortcutChar("É"), "é");

  assert.equal(normalizeContainerShortcutChar(""), null);
  assert.equal(normalizeContainerShortcutChar("   "), null);
  assert.equal(normalizeContainerShortcutChar("ab"), null);
  assert.equal(normalizeContainerShortcutChar("-"), null);
  assert.equal(normalizeContainerShortcutChar("🚀"), null);
  assert.equal(normalizeContainerShortcutChar("İ"), null);
  assert.equal(normalizeContainerShortcutChar("e\u0301"), null);
  assert.equal(normalizeContainerShortcutChar(null), null);
  assert.equal(normalizeContainerShortcutChar(1), null);
});

test("normalizeContainerShortcutsMap deduplicates values, skips forbidden keys, and compares equal maps", () => {
  const malicious = JSON.parse(
    '{"__proto__":"p","constructor":"c","c1":" X ","c2":"x","c3":"!","":"z","c4":"9"}'
  );
  assert.deepEqual(normalizeContainerShortcutsMap(malicious), {
    c1: "x",
    c4: "9",
  });
  assert.deepEqual(normalizeContainerShortcutsMap(null), {});
  assert.deepEqual(normalizeContainerShortcutsMap(["a"]), {});

  assert.equal(
    areContainerShortcutsEqual({ c1: "x", c2: "y" }, { c2: "y", c1: "x" }),
    true
  );
  assert.equal(areContainerShortcutsEqual({ c1: "x" }, { c1: "y" }), false);
  assert.equal(areContainerShortcutsEqual({ c1: "x" }, { c1: "x", c2: "y" }), false);
  assert.equal(areContainerShortcutsEqual(null, {}), true);
});

test("resolveContainerShortcuts merges custom overrides and recomputes displaced auto shortcuts", () => {
  // Baseline: Tech has no unique character
  const base = resolveContainerShortcuts(TECH_SET);
  assert.equal(base.merged.get("work"), "w");
  assert.equal(base.merged.has("tech"), false);
  assert.equal(base.merged.get("hobby"), "b");
  assert.equal(base.merged.get("social"), "s");
  assert.equal(base.merged.get("firefox-default"), "d");

  // Assign "x" to Tech (unused anywhere)
  const withX = resolveContainerShortcuts(TECH_SET, { tech: "x" });
  assert.equal(withX.custom.get("tech"), "x");
  assert.equal(withX.merged.get("tech"), "x");
  assert.equal(withX.merged.get("work"), "w");

  // Assign "w" to Tech: Work falls back to its next unique character ("r")
  const withW = resolveContainerShortcuts(TECH_SET, { tech: "w" });
  assert.equal(withW.merged.get("tech"), "w");
  assert.equal(withW.merged.get("work"), "r");
  assert.equal(withW.auto.get("work"), "r");

  // Assign "b" to Tech: Hobby falls back to "y", while a "Bob" container gets none when "b" is taken
  const withB = resolveContainerShortcuts(TECH_SET, { tech: "b" });
  assert.equal(withB.merged.get("tech"), "b");
  assert.equal(withB.merged.get("hobby"), "y");

  const withExhausted = resolveContainerShortcuts(
    [
      { cookieStoreId: "work", name: "Work" },
      { cookieStoreId: "bob", name: "Bob" },
      { cookieStoreId: "social", name: "Social" },
    ],
    { work: "b" }
  );
  assert.equal(withExhausted.merged.get("work"), "b");
  assert.equal(withExhausted.merged.has("bob"), false);

  // Orphaned custom IDs do not block active containers' auto shortcuts
  const withOrphan = resolveContainerShortcuts(TECH_SET, { "deleted-id": "w" });
  assert.equal(withOrphan.merged.get("work"), "w");
  assert.equal(withOrphan.custom.size, 0);

  // Default can also receive a custom override
  const withDefault = resolveContainerShortcuts(TECH_SET, { "firefox-default": "0" });
  assert.equal(withDefault.custom.get("firefox-default"), "0");
  assert.equal(withDefault.merged.get("firefox-default"), "0");
});

test("validateContainerShortcutInput handles blank, invalid, self-edit, orphan, and duplicate errors", () => {
  const customShortcuts = {
    tech: "x",
    "deleted-id": "z",
  };

  assert.deepEqual(
    validateContainerShortcutInput("   ", {
      containers: TECH_SET,
      customShortcuts,
      excludeCookieStoreId: "tech",
    }),
    { valid: true, char: null }
  );

  assert.deepEqual(
    validateContainerShortcutInput("ab", {
      containers: TECH_SET,
      customShortcuts,
    }),
    { valid: false, error: "Enter a single letter or digit." }
  );

  // Same container keeping its own key is valid
  assert.deepEqual(
    validateContainerShortcutInput("X", {
      containers: TECH_SET,
      customShortcuts,
      excludeCookieStoreId: "tech",
    }),
    { valid: true, char: "x" }
  );

  // Another container trying to claim "x" fails with owner name
  assert.deepEqual(
    validateContainerShortcutInput("x", {
      containers: TECH_SET,
      customShortcuts,
      excludeCookieStoreId: "work",
    }),
    { valid: false, error: "\u201Cx\u201D is already assigned to Tech." }
  );

  // Claiming an auto-assigned key ("w") or orphaned key ("z") is allowed
  assert.deepEqual(
    validateContainerShortcutInput("w", {
      containers: TECH_SET,
      customShortcuts,
      excludeCookieStoreId: "hobby",
    }),
    { valid: true, char: "w" }
  );
  assert.deepEqual(
    validateContainerShortcutInput("z", {
      containers: TECH_SET,
      customShortcuts,
      excludeCookieStoreId: "hobby",
    }),
    { valid: true, char: "z" }
  );
});

test("findCustomShortcutMatch and pruneContainerShortcuts behave cleanly", () => {
  const shortcuts = {
    tech: "t",
    "deleted-id": "z",
  };
  assert.equal(
    findCustomShortcutMatch(TECH_SET, "t", shortcuts)?.cookieStoreId,
    "tech"
  );
  assert.equal(
    findCustomShortcutMatch(TECH_SET, " T ", shortcuts)?.cookieStoreId,
    "tech"
  );
  assert.equal(findCustomShortcutMatch(TECH_SET, "te", shortcuts), null);
  assert.equal(findCustomShortcutMatch(TECH_SET, "z", shortcuts), null);

  assert.deepEqual(pruneContainerShortcuts(shortcuts, TECH_SET), { tech: "t" });
});
