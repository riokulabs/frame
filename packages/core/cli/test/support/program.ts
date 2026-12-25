// Runs the real program as a process of its own, in an app made for the test.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const real = fileURLToPath(new URL("../../dist/command.js", import.meta.url));
const asking = fileURLToPath(new URL("asking.ts", import.meta.url));
const failing = fileURLToPath(new URL("failing.ts", import.meta.url));

/** The exit code and both outputs. */
export const run = (folder: string, ...args: string[]) => start(real, folder, args);
/** The same without blocking, so that several can run at once, and with variables of the environment. */
export async function runBeside(folder: string, args: readonly string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [real, ...args], { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] });
  const [stdout, stderr, [status]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, "close")]);
  return { status, stdout, stderr };
}
/** With the command that asks. */
export const runAsking = (folder: string, ...args: string[]) => start(asking, folder, args);
/** With the command that throws. */
export const runFailing = (folder: string, ...args: string[]) => start(failing, folder, args);

function start(program: string, folder: string, args: readonly string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [program, ...args], {
    ...{ cwd: folder, env: {}, encoding: "utf8", timeout: 10_000 },
  });
  return { status, stdout, stderr };
}

export function folderWith(t: TestContext, files: Record<string, unknown>): string {
  const folder = mkdtempSync(join(tmpdir(), "cli-"));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), JSON.stringify(content));
  }
  return folder;
}

/** What `check --json` answers in `folder`. */
export async function checked(folder: string) {
  const { status, stdout, stderr } = await runBeside(folder, ["check", "--json"]);
  assert.equal(stderr, "");
  assert.equal(stdout.split("\n").length, 2, "one object and a line feed");
  return { status, answer: JSON.parse(stdout) };
}
