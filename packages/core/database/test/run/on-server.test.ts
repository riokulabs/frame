import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const src = join(import.meta.dirname, "../../src");

test("(S) only a run that changes the database sets something outside of a transaction", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  const callers = files.filter((file) => /\b(?:onServer|setUp)\b/u.test(readFileSync(join(src, file), "utf8")));
  // A new question of a running app goes through readAsApp or saveAsApp. These here belong to `migrate`.
  assert.deepEqual(callers.toSorted(), [
    "run/before-run.ts",
    "run/contract-look.ts",
    "run/journal.ts",
    "run/lease.ts",
    "run/move.ts",
    "run/run-forms.ts",
    "run/run.ts",
  ]);
});
