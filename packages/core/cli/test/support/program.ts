// Runs the real program as a process of its own, in an app made for the test.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const real = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
const asking = fileURLToPath(new URL("asking.ts", import.meta.url));

/** The exit code and both outputs. */
export const run = (folder: string, ...args: string[]) => start(real, folder, args);
/** With the command that asks. */
export const runAsking = (folder: string, ...args: string[]) => start(asking, folder, args);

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
