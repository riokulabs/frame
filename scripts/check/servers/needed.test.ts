import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { changedSince } from "../changed.ts";
import { isNeeded } from "./needed.ts";

test("the tests inside other servers run for a change that they look at, and whenever nobody knows what changed", () => {
  for (const [file, expected] of [
    ["packages/core/http/src/server/listener.ts", true],
    ["packages/core/routes/src/answer.ts", true],
    ["packages/public/app/src/index.ts", true],
    ["tests/support/first-action.ts", true],
    ["tests/servers/package-lock.json", true],
    ["packages/core/http-client/src/index.ts", false],
    ["docs/rfcs/0058-routes.md", false],
  ] as const) {
    assert.equal(isNeeded(["README.md", file]), expected, file);
  }
  assert.equal(isNeeded([]), false);
  const root = join(import.meta.dirname, "../../..");
  assert.deepEqual(changedSince(root, "HEAD"), []);
  for (const unknown of ["", "0000000000000000000000000000000000000000"]) {
    assert.equal(isNeeded(changedSince(root, unknown)), true, unknown);
  }
});
