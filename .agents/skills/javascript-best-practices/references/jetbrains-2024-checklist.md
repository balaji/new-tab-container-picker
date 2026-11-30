# JetBrains WebStorm 2024 JavaScript Best Practices — Reference

Summary of principles from David Watson's [*JavaScript Best Practices*](https://blog.jetbrains.com/webstorm/2024/10/javascript-best-practices/) combined with modularization and DRY refactoring patterns.

## 1. Project-Defined Rules Trump General Advice
- Always follow repo lint config (`biome.json`, `eslint.config.*`), `jsconfig.json`/`tsconfig.json`, and team conventions before applying generic style preferences.

## 2. Use Up-to-Date JavaScript (TC39 Stage 3+)
- Prefer modern standard features supported by your target runtime (e.g., Node 24, modern browsers) rather than legacy patterns found in older snippets.

## 3. `const` and `let` Over `var`
```js
// Avoid
var count = 0;
// Prefer
const maxRetries = 3;
let attempts = 0;
```

## 4. `class` + `#private` Fields for Stateful Components
```js
// Prefer native encapsulation for stateful stores/services
export class TtlMap {
  #entries = new Map();
  clear() {
    for (const entry of this.#entries.values()) {
      clearTimeout(entry.timerId);
    }
    this.#entries.clear();
  }
}
```

## 5. Strict Equality (`===` / `!==`)
- Avoid `==` and `!=` to prevent silent type-coercion bugs.

## 6. Arrow Functions, Optional Chaining (`?.`), and Nullish Coalescing (`??`)
```js
// Avoid overwriting valid falsy values like 0 or ""
const timeout = options.timeoutMs || 500;
// Prefer
const timeout = options.timeoutMs ?? 500;
const host = win?.location?.host ?? "";
```

## 7. `async`/`await` with `try/catch`
```js
// Avoid nested .then().catch() chains inside timers or handlers
// Prefer
async function launchPicker() {
  try {
    await tabs.update(tabId, { url });
  } catch (err) {
    await restoreNavigation(tabId, url);
  }
}
```

## 8. Modern Object, Array, `Map`, and `Set` APIs
- `Object.entries(obj)`, `Object.values(obj)`, `Object.keys(obj)`, `Object.fromEntries(entries)`
- `Array.isArray(x)` instead of duck-typing
- Non-mutating `items.toSorted(cmp)` instead of `[...items].sort(cmp)`
- `Map.groupBy(items, keyFn)` for grouping collections
- `Map` for dynamic/non-string keys, `Set` for membership checks

## 9. Built-in `Intl` & `Symbol`
- Use `Intl.PluralRules`, `Intl.NumberFormat`, `Intl.DateTimeFormat` before adding external formatting packages.
- Use `Symbol` for unique non-colliding property keys.

## 10. File-Size Split Heuristics (`<= 500` Lines)
- **State + Persistence** (`*-state.js`): Maps, session hydration, serialization.
- **Concurrency / Infra** (`*-queue.js`, `ttl-store.js`, `async.js`): Queues, timers, listener registries.
- **Pure Domain Logic** (`src/lib/*.js`): Pure functions with zero I/O or DOM dependencies.
- **Orchestration / Controllers** (`background.js`, `options.js`, `picker.js`): Thin wiring layers with symmetrical `destroy()` teardown.
