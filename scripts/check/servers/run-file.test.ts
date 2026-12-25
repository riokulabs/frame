import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runFile } from "./run-file.ts";

test("a file for another server passes only if a test in it ran and none failed", (t) => {
  const root = mkdtempSync(join(tmpdir(), "server-tests-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const line = 'import { test } from "node:test";';
  for (const [code, passed, says] of [
    [`${line} test("one", () => {});`, true, "ok     a.server-test.ts (1 passed, 0 skipped)"],
    ["", false, "FAILED a.server-test.ts: no test ran in it"],
    [`${line} test.skip("one", () => {});`, false, "FAILED a.server-test.ts: no test ran in it"],
    [`${line} test("one", () => { throw new Error(); });`, false, "FAILED a.server-test.ts: exit code 1"],
  ] as const) {
    writeFileSync(join(root, "a.server-test.ts"), code);
    const run = runFile(root, "a.server-test.ts");
    assert.deepEqual([run.passed, run.report.split("\n", 1)[0]], [passed, says]);
  }
});
