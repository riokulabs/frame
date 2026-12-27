import "../scripts/check/containers/in-container.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadApp, lockApp } from "@unpublished/kernel";

const program = join(import.meta.dirname, "lock-crash/program.ts");
const lockFile = "plugins.lock.json";
/** With the number of unfinished files that are there after it. If the new file cannot get its name, the old one has to stay. */
const steps = [
  ["rename fails", 0],
  ["opened", 1],
  ["half written", 2],
  ["written", 3],
  ["on the disk", 4],
  ["renamed", 4],
] as const;

// This shows what is left when a process ends, and not what the disk still holds after a power cut.

/** An app with two configurations, and the whole lock file of each. */
async function write() {
  const folder = mkdtempSync(join(tmpdir(), "app-"));
  const names = ["a", "b", "c", "d"];
  const settings = { type: "object", properties: { text: { type: "string", description: "x".repeat(200_000) } } };
  for (const key of names) {
    const own = join(folder, "node_modules", key);
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, "package.json"), '{ "type": "module" }');
    writeFileSync(join(own, "index.js"), `export default { key: "${key}" };`);
    const manifest = { format: 1, framework: "~0.0.0", key, module: "./index.js", settings };
    writeFileSync(join(own, "plugin.manifest.json"), JSON.stringify(manifest));
  }
  const texts: string[] = [];
  for (const [size, plugins] of [
    ["small", names.slice(1)],
    ["large", names],
  ] as const) {
    const config = JSON.stringify({ app: "helpdesk", plugins });
    writeFileSync(join(folder, `${size}.json`), config);
    writeFileSync(join(folder, "app.config.json"), config);
    assert.equal((await lockApp(folder)).ok, true);
    texts.push(readFileSync(join(folder, lockFile), "utf8"));
  }
  return { folder, texts };
}

/** Starts the program, waits until it stands still at this step of writing the lock file, and ends it without a warning. */
async function endAt(step: string, folder: string, before: string) {
  const child = spawn(process.execPath, [program, folder, before, step], { stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(child, "close");
  await Promise.race([once(child.stdout, "data"), closed]);
  child.kill("SIGKILL");
  assert.deepEqual(await closed, [null, "SIGKILL"], `It never came to the step "${step}".`);
}

/** The unfinished files that ended processes left, with their text. */
const unfinishedIn = (folder: string) =>
  readdirSync(folder)
    .filter((name) => name.endsWith(".tmp"))
    .sort()
    .map((name) => [name, readFileSync(join(folder, name), "utf8")]);

for (const before of ["a lock file", "no lock file"]) {
  test(`S-013.2 with ${before} before, a process that is ended leaves a whole one or that`, async () => {
    const { folder, texts } = await write();
    const [small, large] = texts;
    const leftBy = async (step: string) => {
      await endAt(step, folder, before);
      return existsSync(join(folder, lockFile)) ? readFileSync(join(folder, lockFile), "utf8") : undefined;
    };
    for (const [step, unfinished] of steps) {
      // The large one is locked at the start, so the program writes the small one. Without any, it writes the large one.
      const old = before === "a lock file" ? large : undefined;
      const next = before === "a lock file" ? small : large;
      const left = await leftBy(step);
      assert.ok(left === (step === "renamed" ? next : old), `The step "${step}" left ${left?.length} characters.`);
      assert.equal(unfinishedIn(folder).length, unfinished, step);
    }

    const unfinished = unfinishedIn(folder);
    assert.equal((await lockApp(folder)).ok, true);
    assert.equal((await loadApp(folder, { APP__CORE__ENVIRONMENT: "development" })).ok, true);
    assert.deepEqual(unfinishedIn(folder), unfinished);
    rmSync(folder, { recursive: true });
  });
}
