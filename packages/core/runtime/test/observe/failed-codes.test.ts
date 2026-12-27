import assert from "node:assert/strict";
import { test } from "node:test";
import { failedEvent } from "../../src/observe/observe.ts";

test("(S) a failure has the level of whose fault it is, and a code that nobody knows is not shown", () => {
  const levels = {
    error: [
      "action.hook_failed",
      "system.busy",
      "system.outcome_unknown",
      "workspace.unavailable",
      "database.too_slow",
    ],
    info: ["access.denied", "auth.required", "action.refused", "data.not_found", "request.unknown_address"],
  };
  for (const [level, codes] of Object.entries(levels)) {
    for (const code of codes) {
      assert.deepEqual(failedEvent(code), { name: code, level });
    }
  }
  for (const code of ["ana@example.com", "database.ana", "constructor", ""]) {
    assert.deepEqual(failedEvent(code), { name: "code.unknown", level: "error" }, code);
  }
});
