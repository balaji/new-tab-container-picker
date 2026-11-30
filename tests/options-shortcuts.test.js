import assert from "node:assert/strict";
import test from "node:test";
import { createOptionsController } from "../src/options/options.js";
import { createOptionsFakeDom } from "./helpers/fake-dom.js";
import { createMockOptionsBrowser } from "./helpers/mock-ui-browser.js";

test("shortcut recorder captures valid combos on macOS, handles Escape/Tab/errors, and supports Reset and Clear", async () => {
  const dom = createOptionsFakeDom();
  const mock = createMockOptionsBrowser();
  const controller = await createOptionsController({
    browserApi: mock.browserApi,
    doc: dom.doc,
    win: dom.win,
    isMac: true,
    statusDurationMs: 25,
  });

  await dom.shortcutInput.focus();
  assert.equal(dom.shortcutInput.dataset.recording, "true");
  assert.equal(dom.shortcutInput.value, "");
  assert.equal(dom.shortcutInput.placeholder, "Press shortcut…");

  await dom.shortcutInput.dispatch("keydown", {
    altKey: true,
    code: "AltLeft",
    key: "Alt",
  });
  assert.equal(mock.updateCalls.length, 0);

  await dom.shortcutInput.dispatch("keydown", {
    shiftKey: true,
    code: "KeyY",
    key: "Y",
  });
  assert.equal(mock.updateCalls.length, 0);
  assert.match(dom.statusEl.className, /save-status--error/);

  const saveRes = await dom.shortcutInput.dispatch("keydown", {
    metaKey: true,
    shiftKey: true,
    code: "KeyY",
    key: "Y",
  });
  assert.equal(saveRes.prevented, true);
  assert.equal(saveRes.stopped, true);
  assert.deepEqual(mock.updateCalls, [
    { name: "_execute_action", shortcut: "Command+Shift+Y" },
  ]);
  assert.equal(dom.shortcutInput.value, "Command+Shift+Y");
  assert.equal(dom.statusEl.textContent, "Shortcut saved");

  await dom.shortcutInput.focus();
  const tabRes = await dom.shortcutInput.dispatch("keydown", { key: "Tab" });
  assert.equal(tabRes.prevented, false);

  await dom.shortcutInput.dispatch("keydown", { key: "Escape", code: "Escape" });
  assert.equal(dom.shortcutInput.value, "Command+Shift+Y");

  await dom.clearBtn.dispatch("click");
  assert.deepEqual(mock.updateCalls.at(-1), {
    name: "_execute_action",
    shortcut: "",
  });
  assert.equal(dom.shortcutInput.value, "Not set");
  assert.equal(dom.clearBtn.disabled, true);
  assert.equal(dom.statusEl.textContent, "Shortcut cleared");

  await dom.resetBtn.dispatch("click");
  assert.deepEqual(mock.resetCalls, ["_execute_action"]);
  assert.equal(dom.shortcutInput.value, "Command+Shift+U");
  assert.equal(dom.clearBtn.disabled, false);
  assert.equal(dom.statusEl.textContent, "Shortcut reset to default");

  mock.setCommandShortcut("MacCtrl+T");
  await dom.win.dispatchFocus();
  assert.equal(dom.shortcutInput.value, "Control+T");
  assert.equal(controller.getState().shortcut, "MacCtrl+T");

  controller.destroy();
});

test("shortcut recorder surfaces Firefox commands.update rejections cleanly", async () => {
  const dom = createOptionsFakeDom();
  const mock = createMockOptionsBrowser({}, { failCommandUpdate: true });
  const controller = await createOptionsController({
    browserApi: mock.browserApi,
    doc: dom.doc,
    win: dom.win,
    isMac: false,
  });

  await dom.shortcutInput.focus();
  await dom.shortcutInput.dispatch("keydown", {
    ctrlKey: true,
    shiftKey: true,
    code: "KeyK",
    key: "K",
  });
  assert.equal(dom.statusEl.textContent, "Shortcut in use by Firefox");
  assert.match(dom.statusEl.className, /save-status--error/);
  assert.equal(controller.getState().shortcut, "Ctrl+Shift+U");

  controller.destroy();
});

test("destroy unregisters all DOM, window, and storage listeners", async () => {
  const dom = createOptionsFakeDom();
  const mock = createMockOptionsBrowser();
  const controller = await createOptionsController({
    browserApi: mock.browserApi,
    doc: dom.doc,
    win: dom.win,
  });

  assert.equal(dom.openOnNewTabInput.listeners.get("change").length, 1);
  assert.equal(dom.openOnExternalLinkInput.listeners.get("change").length, 1);
  assert.equal(dom.autoOpenInput.listeners.get("change").length, 1);
  assert.equal(dom.groupByContainerInput.listeners.get("change").length, 1);
  assert.equal(dom.containerGroupOrderSelect.listeners.get("change").length, 1);
  assert.equal(dom.shortcutInput.listeners.get("focus").length, 1);
  assert.equal(dom.shortcutInput.listeners.get("click").length, 1);
  assert.equal(dom.shortcutInput.listeners.get("blur").length, 1);
  assert.equal(dom.shortcutInput.listeners.get("keydown").length, 1);
  assert.equal(dom.resetBtn.listeners.get("click").length, 1);
  assert.equal(dom.clearBtn.listeners.get("click").length, 1);
  assert.equal(dom.winListeners.get("focus").length, 1);
  assert.equal(mock.onChangedListeners.size, 1);

  controller.destroy();

  assert.equal(dom.openOnNewTabInput.listeners.get("change").length, 0);
  assert.equal(dom.openOnExternalLinkInput.listeners.get("change").length, 0);
  assert.equal(dom.autoOpenInput.listeners.get("change").length, 0);
  assert.equal(dom.groupByContainerInput.listeners.get("change").length, 0);
  assert.equal(dom.containerGroupOrderSelect.listeners.get("change").length, 0);
  assert.equal(dom.shortcutInput.listeners.get("focus").length, 0);
  assert.equal(dom.shortcutInput.listeners.get("click").length, 0);
  assert.equal(dom.shortcutInput.listeners.get("blur").length, 0);
  assert.equal(dom.shortcutInput.listeners.get("keydown").length, 0);
  assert.equal(dom.resetBtn.listeners.get("click").length, 0);
  assert.equal(dom.clearBtn.listeners.get("click").length, 0);
  assert.equal(dom.winListeners.get("focus").length, 0);
  assert.equal(mock.onChangedListeners.size, 0);
});
