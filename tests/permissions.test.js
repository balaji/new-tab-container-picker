import assert from "node:assert/strict";
import test from "node:test";
import {
  EXTERNAL_LINK_PERMISSION_QUERY,
  hasPermissions,
  removePermissions,
  requestPermissions,
} from "../src/lib/permissions.js";

test("hasPermissions checks permissions safely with configurable fallback", async () => {
  assert.equal(
    await hasPermissions(undefined, EXTERNAL_LINK_PERMISSION_QUERY, {
      fallback: true,
    }),
    true
  );
  assert.equal(
    await hasPermissions(
      {
        contains: async () => {
          throw new Error("fail");
        },
      },
      EXTERNAL_LINK_PERMISSION_QUERY,
      { fallback: false }
    ),
    false
  );

  let receivedQuery = null;
  const granted = await hasPermissions(
    {
      contains: async (query) => {
        receivedQuery = query;
        return true;
      },
    },
    EXTERNAL_LINK_PERMISSION_QUERY
  );
  assert.equal(granted, true);
  assert.deepEqual(receivedQuery, {
    permissions: ["tabs", "webRequest", "webRequestBlocking"],
    origins: ["http://*/*", "https://*/*"],
  });
});

test("requestPermissions invokes permissions.request synchronously and handles denials/errors", async () => {
  let calledSynchronously = false;
  const promise = requestPermissions(
    {
      request: () => {
        calledSynchronously = true;
        return Promise.resolve(true);
      },
    },
    { permissions: ["tabs"] }
  );
  assert.equal(calledSynchronously, true);
  assert.equal(await promise, true);

  assert.equal(
    await requestPermissions(
      {
        request: async () => {
          throw new Error("rejected");
        },
      },
      { permissions: ["tabs"] }
    ),
    false
  );
});

test("removePermissions removes permissions safely and ignores missing API or errors", async () => {
  assert.equal(await removePermissions(undefined, { permissions: ["tabs"] }), false);
  assert.equal(
    await removePermissions({ remove: async () => true }, { permissions: ["tabs"] }),
    true
  );
  assert.equal(
    await removePermissions(
      {
        remove: async () => {
          throw new Error("err");
        },
      },
      { permissions: ["tabs"] }
    ),
    false
  );
});
