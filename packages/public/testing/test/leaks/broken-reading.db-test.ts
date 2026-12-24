// The leak test finds a mistake of the framework itself: in a copy, reading is no longer tied to the workspace (S-024.2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { reportWith, withoutWorkspace } from "./support/broken-copy.ts";
import { foundIn } from "./support/desk.ts";

test("S-024.2: with a copy of the framework in which nothing is broken, the app passes", async () => {
  const report = await reportWith(() => {});
  assert.deepEqual([report.problems, report.result], [[], "passed"]);
});

test("(S) S-024.2: without the workspace in the statements that read a ticket, the leak test fails", async () => {
  const found = foundIn(await reportWith(withoutWorkspace("select")));
  assert.ok(
    found.some(([code]) => code === "leak.found"),
    JSON.stringify(found),
  );
});
