import "../scripts/check/containers/in-container.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isThere } from "./support/dev.ts";
import { begun, so } from "./support/processes.ts";

test("a stop is not lost while the other processes still load their code", { timeout: 30_000 }, async (t) => {
  const app = await begun(t);
  const { pid } = app.child;
  let processes: number[] = [];
  await so(app, "all four have been started", () => {
    processes = (readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").match(/\d+/gu) ?? []).map(Number);
    return processes.length === 4;
  });
  app.child.kill("SIGTERM");
  assert.deepEqual(await app.ended, [0, null], app.text);
  assert.deepEqual(processes.filter(isThere), []);
  assert.doesNotMatch(app.text, /"event":"processes\.running"/u);
});
