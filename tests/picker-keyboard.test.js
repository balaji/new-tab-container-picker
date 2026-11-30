import assert from "node:assert/strict";
import test from "node:test";
import { createKeyboardHandler } from "../src/picker/keyboard-handler.js";

function makeKeyEvent(key, extra = {}) {
  return {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
    ...extra,
  };
}

test("createKeyboardHandler handles navigation, confirmation, escape, settings focus, and refocus", () => {
  const searchInput = { value: "" };
  const settingsBtn = {};
  const regroupBtn = {};
  const manageBtn = {};
  const doc = { activeElement: searchInput };

  const events = [];
  let focusCalls = 0;
  let itemCount = 3;
  let suspended = false;

  const handleKeyDown = createKeyboardHandler({
    doc,
    searchInput,
    settingsBtn,
    regroupBtn,
    manageBtn,
    isSuspended: () => suspended,
    onEscapeSuspended: () => {
      events.push(["escape-suspended"]);
      return true;
    },
    focusSearchInput: () => {
      focusCalls += 1;
      doc.activeElement = searchInput;
    },
    getItemCount: () => itemCount,
    onMove: (d) => events.push(["move", d]),
    onJump: (e) => events.push(["jump", e]),
    onConfirm: () => events.push(["confirm"]),
    onCancel: () => events.push(["cancel"]),
  });

  // Escape
  const esc = makeKeyEvent("Escape");
  handleKeyDown(esc);
  assert.equal(esc.prevented, true);

  // ArrowDown / Ctrl+N and ArrowUp / Ctrl+P
  handleKeyDown(makeKeyEvent("ArrowDown"));
  handleKeyDown(makeKeyEvent("n", { ctrlKey: true }));
  handleKeyDown(makeKeyEvent("ArrowUp"));
  handleKeyDown(makeKeyEvent("p", { ctrlKey: true }));

  // Alt+ArrowDown / Alt+ArrowUp still navigate without triggering reorder in read-only picker
  const altDown = makeKeyEvent("ArrowDown", { altKey: true });
  const altUp = makeKeyEvent("ArrowUp", { altKey: true });
  handleKeyDown(altDown);
  handleKeyDown(altUp);
  assert.equal(altDown.prevented, true);
  assert.equal(altUp.prevented, true);

  // Home / End when search input is empty
  handleKeyDown(makeKeyEvent("Home"));
  handleKeyDown(makeKeyEvent("End"));

  // Home / End ignored by list navigation when search input has text and is focused
  searchInput.value = "work";
  const homeWhileTyping = makeKeyEvent("Home");
  handleKeyDown(homeWhileTyping);
  assert.equal(homeWhileTyping.prevented, false);

  // Enter confirms
  const enter = makeKeyEvent("Enter");
  handleKeyDown(enter);
  assert.equal(enter.prevented, true);

  // Settings button focused: Enter/Space pass through, ArrowDown refocuses searchInput, printable key refocuses
  doc.activeElement = settingsBtn;
  const settingsEnter = makeKeyEvent("Enter");
  const settingsSpace = makeKeyEvent(" ");
  handleKeyDown(settingsEnter);
  handleKeyDown(settingsSpace);
  assert.equal(settingsEnter.prevented, false);
  assert.equal(settingsSpace.prevented, false);

  handleKeyDown(makeKeyEvent("ArrowDown"));
  assert.equal(focusCalls, 1);
  assert.equal(doc.activeElement, searchInput);

  doc.activeElement = settingsBtn;
  handleKeyDown(makeKeyEvent("w"));
  assert.equal(focusCalls, 2);
  assert.equal(doc.activeElement, searchInput);

  // Regroup button focused: Enter/Space pass through, ArrowUp refocuses searchInput
  doc.activeElement = regroupBtn;
  const regroupEnter = makeKeyEvent("Enter");
  const regroupSpace = makeKeyEvent(" ");
  handleKeyDown(regroupEnter);
  handleKeyDown(regroupSpace);
  assert.equal(regroupEnter.prevented, false);
  assert.equal(regroupSpace.prevented, false);

  handleKeyDown(makeKeyEvent("ArrowUp"));
  assert.equal(focusCalls, 3);
  assert.equal(doc.activeElement, searchInput);

  // Manage containers button focused: Enter/Space pass through, ArrowDown refocuses searchInput
  doc.activeElement = manageBtn;
  const manageEnter = makeKeyEvent("Enter");
  const manageSpace = makeKeyEvent(" ");
  handleKeyDown(manageEnter);
  handleKeyDown(manageSpace);
  assert.equal(manageEnter.prevented, false);
  assert.equal(manageSpace.prevented, false);
  handleKeyDown(makeKeyEvent("ArrowDown"));
  assert.equal(focusCalls, 4);
  assert.equal(doc.activeElement, searchInput);

  // Suspended mode suppresses list shortcuts and routes non-composing Escape
  suspended = true;
  const suspendedDown = makeKeyEvent("ArrowDown");
  handleKeyDown(suspendedDown);
  assert.equal(suspendedDown.prevented, false);
  const suspendedEsc = makeKeyEvent("Escape");
  handleKeyDown(suspendedEsc);
  assert.equal(suspendedEsc.prevented, true);
  suspended = false;

  // Home/End no-op when itemCount === 0
  itemCount = 0;
  searchInput.value = "";
  const homeEmpty = makeKeyEvent("Home");
  handleKeyDown(homeEmpty);
  assert.equal(homeEmpty.prevented, false);

  assert.deepEqual(events, [
    ["cancel"],
    ["move", 1],
    ["move", 1],
    ["move", -1],
    ["move", -1],
    ["move", 1],
    ["move", -1],
    ["jump", "start"],
    ["jump", "end"],
    ["confirm"],
    ["move", 1],
    ["move", -1],
    ["move", 1],
    ["escape-suspended"],
  ]);
});
