import assert from "node:assert/strict";
import test from "node:test";
import { createPickerClient } from "../src/picker/picker-client.js";
import { createAnnouncerSpy } from "./helpers/mock-ui-browser.js";

test("picker client supports preview mode load (with Default last), pick, cancel reset, and settings notice", async () => {
  const announcer = createAnnouncerSpy();
  let resetCalls = 0;

  const client = createPickerClient({
    browserApi: undefined,
    win: { location: { search: "?preview=1&autoOpen=1" } },
    announcer,
    onPreviewReset: () => {
      resetCalls += 1;
    },
  });

  assert.equal(client.isPreviewMode, true);
  assert.equal(client.isInTabMode, false);
  const loaded = await client.loadState();
  assert.equal(loaded.isPreview, true);
  assert.equal(loaded.unavailableReason, null);
  assert.equal(loaded.autoOpenSingleMatch, true);
  assert.equal(loaded.containers.length, 5);
  assert.equal(loaded.containers[0].isDefault, false);
  assert.equal(loaded.containers.at(-1).isDefault, true);

  await client.pickContainer("firefox-container-2", "Work");
  assert.equal(client.isSettled(), false);
  assert.deepEqual(announcer.calls.at(-1), ["immediate", "Preview selected: Work"]);

  await client.cancelEscape();
  assert.equal(client.isSettled(), false);
  assert.equal(resetCalls, 1);

  await client.openSettings();
  assert.deepEqual(announcer.calls.at(-1), [
    "immediate",
    "Preview mode: settings unavailable",
  ]);
});

test("picker client toolbar popup mode detects private windows and disabled/empty containers", async () => {
  const privateClient = createPickerClient({
    browserApi: {
      windows: { getCurrent: async () => ({ incognito: true }) },
      contextualIdentities: {
        query: async () => [{ cookieStoreId: "firefox-container-1", name: "Personal" }],
      },
      storage: { local: { get: async () => ({ autoOpenSingleMatch: true }) } },
    },
    win: { location: { search: "" } },
    announcer: createAnnouncerSpy(),
  });
  const privateState = await privateClient.loadState();
  assert.equal(privateState.unavailableReason, "private-window");
  assert.deepEqual(privateState.containers, []);

  const disabledClient = createPickerClient({
    browserApi: {
      windows: { getCurrent: async () => ({ incognito: false }) },
      contextualIdentities: {
        query: async () => {
          throw new Error("Contextual identities disabled");
        },
      },
      storage: { local: { get: async () => ({ autoOpenSingleMatch: true }) } },
    },
    win: { location: { search: "" } },
    announcer: createAnnouncerSpy(),
  });
  const disabledState = await disabledClient.loadState();
  assert.equal(disabledState.unavailableReason, "containers-disabled");
  assert.deepEqual(disabledState.containers, []);
  assert.equal(disabledState.autoOpenSingleMatch, true);
});

test("picker client toolbar popup mode creates tabs at end of strip, enforces settled guard, and opens settings", async () => {
  const createdTabsA = [];
  let closedA = 0;
  const clientA = createPickerClient({
    browserApi: {
      windows: { getCurrent: async () => ({ incognito: false }) },
      contextualIdentities: {
        query: async () => [
          { cookieStoreId: "firefox-container-1", name: "Personal", color: "blue" },
        ],
      },
      storage: { local: { get: async () => ({ autoOpenSingleMatch: true }) } },
      tabs: {
        async create(props) {
          createdTabsA.push(props);
          return { id: 101 };
        },
      },
    },
    win: {
      location: { search: "" },
      close: () => {
        closedA += 1;
      },
    },
    announcer: createAnnouncerSpy(),
  });

  const loadedA = await clientA.loadState();
  assert.equal(loadedA.unavailableReason, null);
  assert.equal(loadedA.autoOpenSingleMatch, true);
  assert.equal(loadedA.containers[0].name, "Personal");
  assert.equal(loadedA.containers[1].name, "Default");

  await clientA.pickContainer("firefox-container-1", "Personal");
  assert.equal(clientA.isSettled(), true);
  assert.deepEqual(createdTabsA, [
    { cookieStoreId: "firefox-container-1", active: true },
  ]);
  assert.equal(closedA, 1);

  await clientA.cancelEscape();
  await clientA.openSettings();
  assert.equal(closedA, 1);

  const createdTabsB = [];
  let closedB = 0;
  const clientB = createPickerClient({
    browserApi: {
      contextualIdentities: { query: async () => [] },
      runtime: {
        async sendMessage(message) {
          createdTabsB.push({ message });
          return { ok: true };
        },
      },
      tabs: {
        async create(props) {
          createdTabsB.push(props);
          return { id: 102 };
        },
      },
    },
    win: {
      location: { search: "" },
      close: () => {
        closedB += 1;
      },
    },
    announcer: createAnnouncerSpy(),
  });

  await clientB.pickContainer("firefox-default", "Default");
  // Default popup pick tells the background to skip its own new tab before creating it
  assert.deepEqual(createdTabsB, [
    { message: { type: "expect-own-new-tab" } },
    { cookieStoreId: "firefox-default", active: true },
  ]);
  assert.equal(closedB, 1);

  let closedEscape = 0;
  const clientEscape = createPickerClient({
    browserApi: { contextualIdentities: { query: async () => [] } },
    win: {
      location: { search: "" },
      close: () => {
        closedEscape += 1;
      },
    },
    announcer: createAnnouncerSpy(),
  });
  await clientEscape.cancelEscape();
  assert.equal(clientEscape.isSettled(), true);
  assert.equal(closedEscape, 1);

  let openedOptions = 0;
  let closedSettings = 0;
  const clientSettings = createPickerClient({
    browserApi: {
      contextualIdentities: { query: async () => [] },
      runtime: {
        async openOptionsPage() {
          openedOptions += 1;
          throw new Error("Options error");
        },
      },
    },
    win: {
      location: { search: "" },
      close: () => {
        closedSettings += 1;
      },
    },
    announcer: createAnnouncerSpy(),
  });
  await clientSettings.openSettings();
  assert.equal(openedOptions, 1);
  assert.equal(closedSettings, 1);
  assert.equal(clientSettings.isSettled(), true);
});

test("picker client keeps the toolbar popup open when tab creation fails", async () => {
  let closed = 0;
  const errors = [];
  const client = createPickerClient({
    browserApi: {
      contextualIdentities: { query: async () => [] },
      tabs: {
        async create() {
          throw new Error("create failed");
        },
      },
    },
    win: {
      location: { search: "" },
      close: () => {
        closed += 1;
      },
    },
    announcer: createAnnouncerSpy(),
    onError: (message) => errors.push(message),
  });

  await client.pickContainer("firefox-container-1", "Personal");
  assert.equal(closed, 0);
  assert.equal(client.isSettled(), false);
  assert.equal(errors.length, 1);
});

test("picker client regroupCurrentWindow sends message and closes popup (or stays open for pending external link)", async () => {
  const sentMessages = [];
  let closed = 0;
  const popupClient = createPickerClient({
    browserApi: {
      contextualIdentities: { query: async () => [] },
      windows: {
        async getCurrent() {
          return { id: 15, incognito: false };
        },
      },
      runtime: {
        async sendMessage(msg) {
          sentMessages.push(msg);
          return { ok: true };
        },
      },
    },
    win: {
      location: { search: "" },
      close() {
        closed += 1;
      },
    },
    announcer: createAnnouncerSpy(),
  });

  await popupClient.regroupCurrentWindow();
  assert.deepEqual(sentMessages, [{ type: "regroup-current-window", windowId: 15 }]);
  assert.equal(closed, 1);
  assert.equal(popupClient.isSettled(), true);

  // In-tab mode with targetUrl keeps picker open and announces completion
  const pendingMessages = [];
  const announcer = createAnnouncerSpy();
  const pendingClient = createPickerClient({
    browserApi: {
      contextualIdentities: { query: async () => [] },
      windows: {
        async getCurrent() {
          return { id: 22, incognito: false };
        },
      },
      runtime: {
        async sendMessage(msg) {
          pendingMessages.push(msg);
          return { ok: true };
        },
      },
    },
    win: {
      location: { search: "?mode=tab&url=https%3A%2F%2Fexample.com" },
      close() {
        throw new Error("must not close");
      },
    },
    announcer,
  });

  await pendingClient.regroupCurrentWindow();
  assert.deepEqual(pendingMessages, [{ type: "regroup-current-window", windowId: 22 }]);
  assert.equal(pendingClient.isSettled(), false);
  assert.equal(announcer.calls.at(-1)[1], "Container tabs regrouped");
});
