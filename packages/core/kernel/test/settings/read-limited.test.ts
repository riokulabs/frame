import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { readLimited } from "../../src/settings/read-limited.ts";
import { fileWith, folder } from "../support/settings-app.ts";

const noPipes = process.platform === "win32" ? "Windows has no such pipes" : false;

function pipeFor(context: TestContext): string {
  const path = join(folder, context.name.replaceAll(/\W/g, "-"));
  execFileSync("mkfifo", [path]);
  return path;
}

test("RFC 10 rule 29: a file has at most so many bytes", async () => {
  assert.deepEqual(await readLimited(fileWith("abc"), 3, 1000), { ok: true, bytes: new TextEncoder().encode("abc") });
  assert.deepEqual(await readLimited(fileWith("abcd"), 3, 1000), { ok: false, reason: "too large" });
  assert.deepEqual(await readLimited(fileWith(""), 3, 1000), { ok: true, bytes: new Uint8Array() });
});

test("RFC 10 rule 29: a pipe that nobody writes to is given up", { skip: noPipes }, async (context) => {
  assert.deepEqual(await readLimited(pipeFor(context), 10, 50), { ok: false, reason: "too late" });
});

test("RFC 10 rule 29: a pipe is read until its writer closes it", { skip: noPipes }, async (context) => {
  const path = pipeFor(context);
  const reading = readLimited(path, 10, 5000);
  await wait(30); // The writer comes late, and pauses between two parts.
  const writer = await open(path, "w");
  await writer.write("ab");
  await wait(30);
  await writer.write("cd");
  await writer.close();
  assert.deepEqual(await reading, { ok: true, bytes: new TextEncoder().encode("abcd") });
});

test("a file that may not be read gives the word of the system", async () => {
  assert.deepEqual(await readLimited(join(fileWith("a"), "b"), 10, 1000), {
    ok: false,
    reason: "unreadable",
    code: "ENOTDIR",
  });
});
