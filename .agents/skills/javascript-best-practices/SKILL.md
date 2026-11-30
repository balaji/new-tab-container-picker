---
name: javascript-best-practices
description: >-
  Review, write, and refactor JavaScript code using modern JavaScript best practices
  (JetBrains WebStorm 2024 guidelines), DRY deduplication, and domain/layer-driven
  modularization with a 500-line file-size heuristic. Use when reviewing JS code,
  planning refactors, splitting large files, or establishing JS quality standards.
---

# JavaScript Best Practices

Use this workflow when reviewing, writing, or refactoring JavaScript codebases.

## 1. Check Project-Defined Practices First

Project rules always override general guidelines:
1. Inspect `package.json`, `biome.json` / `.eslintrc*`, `tsconfig.json` / `jsconfig.json`, and CI workflows (`.github/workflows/*`).
2. Follow existing naming, module format (ESM/CJS), formatting, and JSDoc/type conventions.
3. If no JS linter or size guard exists, recommend adding one (e.g., Biome + `jsconfig.json` with `checkJs: true`).

## 2. File-Size & Architecture Heuristic (`<= 500` Lines)

Treat **500 lines** as the upper threshold for any source, test, or stylesheet file. Split files along clear boundaries:

- **Domain-driven split**: Separate independent features/workflows (e.g., `shortcut-controller.js` vs. `settings-form.js`; `picker-launcher.js` vs. `permissions-controller.js`).
- **Design/layer-driven split**: Separate pure domain logic (`src/lib/`), state/persistence (`group-state.js`), concurrency/infra (`window-queue.js`), and orchestration/entry points (`background.js`).
- **Test splitting**: Keep test files under 500 lines by grouping by feature/scenario and extracting shared mocks into `tests/helpers/` (excluded from `*.test.js` globs).

## 3. DRY & Deduplication Audit

Look for and consolidate repeated patterns:
- **Shared constants & schemas**: Centralize permission lists, storage keys, and default schemas in one module; validate via loops/tables rather than repeated ternaries.
- **Timer / TTL stores**: Extract `TtlMap` / `TtlSet` classes with `#private` state so `setTimeout` / `clearTimeout` cleanup is guaranteed on overwrite, delete, and `destroy()`.
- **Async & lifecycle helpers**: Extract single-flight coalescing runners, once-latches, and symmetrical listener registries (`clear()` on `destroy()`).
- **Test fixtures**: Share fake DOMs, event emitters, and browser mocks across suites instead of copy-pasting them per file.

## 4. Modern JavaScript Checklist (JetBrains WebStorm 2024)

Apply modern ECMAScript (TC39 Stage 3+ / ES2024) idioms:
- **`const` and `let` only**: Never use `var`; default to `const`.
- **Strict equality**: Always use `===` and `!==`.
- **Safe property access & defaults**: Use `?.` (optional chaining) and `??` (nullish coalescing) instead of `||` when `0`, `""`, or `false` are valid.
- **`async`/`await` + `try/catch`**: Prefer `async`/`await` over `.then()`/`.catch()` chains; never leave `async` timer/event callbacks without `try/catch` when rejections would go unhandled.
- **`class` with `#private` fields**: Prefer ES classes with native `#` private fields over sprawling multi-variable closure factories for stateful services.
- **Built-in data & collection APIs**: Use `Object.entries()`, `Object.values()`, `Object.keys()`, `Object.fromEntries()`, `Array.isArray()`, `Map`, `Set`, `Map.groupBy()`, and non-mutating `toSorted()`.
- **Arrow functions**: Use for callbacks and concise expressions while preserving lexical `this`.
- **Built-in `Intl` & `Symbol`**: Prefer `Intl` (`PluralRules`, `DateTimeFormat`, `NumberFormat`) over heavy formatting/localization deps, and `Symbol` for collision-free hidden keys.
- **Consistent tests**: Maintain fast unit and integration tests using the project's runner (e.g., `node --test`).

For concrete before/after examples, see [the JetBrains 2024 reference checklist](./references/jetbrains-2024-checklist.md).

## 5. Verification

Before finishing any review or refactor, run the project's verification suite:
1. Run unit/integration tests (`npm test`).
2. Run JS linter/formatter checks (`npm run lint:js` or equivalent).
3. Verify file line counts (`npm run lint:sizes` or `wc -l`).
4. Run platform/packaging checks if present (e.g., `npm run lint` for `web-ext`).
