// The leak test finds a mistake of the framework itself: in a copy, deleting is not tied to the workspace (S-024.2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { reportWith, withoutWorkspace } from "./support/broken-copy.ts";
import { foundIn } from "./support/desk.ts";

test("(S) S-024.2: without the workspace in the statements that delete a ticket, the leak test fails", async () => {
  const report = await reportWith(withoutWorkspace("delete"));
  const found = foundIn(report);
  assert.ok(
    found.some(([code]) => code === "leak.found"),
    JSON.stringify(report.problems),
  );
});
