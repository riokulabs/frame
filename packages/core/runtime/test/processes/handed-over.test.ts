import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

test("a connection that a stopping process refuses goes to the other one, which goes on answering", async () => {
  const script = join(import.meta.dirname, "support/refusing.ts");
  const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 20_000 });
  assert.deepEqual(
    JSON.parse(stdout),
    Array.from({ length: 5 }, () => "answered"),
  );
});
