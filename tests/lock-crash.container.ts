import "../scripts/check/containers/in-container.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { on, once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { loadApp, lockApp } from "@unpublished/kernel";

const program = join(import.meta.dirname, "lock-crash/program.ts");
const lockFile = "plugins.lock.json";
const mostEnds = 200;

// This shows what is left when a process ends, and not what the disk still holds after a power cut.

/** An app with two configurations, and the whole lock file of each. They are large, so that writing them takes time. */
async function write() {
  const folder = mkdtempSync(join(tmpdir(), "app-"));
  const names = ["a", "b", "c", "d"];
  const settings = { type: "object", properties: { text: { type: "string", description: "x".repeat(200_000) } } };
  for (const key of names) {
    const own = join(folder, "node_modules", key);
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, "package.json"), '{ "type": "module" }');
    writeFileSync(join(own, "index.js"), `export default { key: "${key}" };`);
    const manifest = { format: 1, key, module: "./index.js", settings };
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

/** Starts the program, waits until its first round is over, and ends it without a warning when `moment` comes. */
async function endAt(moment: (begins: () => Promise<unknown>) => Promise<unknown>, folder: string, before: string) {
  const child = spawn(process.execPath, [program, folder, before], { stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(child, "close");
  const begins = () => Promise.race([once(child.stdout, "data"), closed]);
  await begins();
  await begins();
  await moment(begins);
  child.kill("SIGKILL");
  assert.deepEqual(await closed, [null, "SIGKILL"]);
}

/** At this part of a round. The round before shows how long one is. */
const inRound = (part: number) => async (begins: () => Promise<unknown>) => {
  const started = performance.now();
  await begins();
  await pause(part * (performance.now() - started));
};

/** So long after the writing began, which a new unfinished file shows. It is short, so few moments of a round hit it. */
const inWriting = (milliseconds: number, folder: string) => async () => {
  const watcher = watch(folder);
  for await (const [, name] of on(watcher, "change", { signal: AbortSignal.timeout(30_000) })) {
    if (String(name).startsWith(lockFile)) {
      break;
    }
  }
  watcher.close();
  if (milliseconds > 0) {
    await pause(milliseconds);
  }
};

/** The unfinished files that ended processes left, with their text. */
const unfinishedIn = (folder: string) =>
  readdirSync(folder)
    .filter((name) => name.endsWith(".tmp"))
    .sort()
    .map((name) => [name, readFileSync(join(folder, name), "utf8")]);

for (const [before, enough] of [
  ["a lock file", 20],
  ["no lock file", 5],
] as const) {
  test(`S-013.2 with ${before} before, a process that is ended leaves a whole one or that`, async (t) => {
    const { folder, texts } = await write();
    let hits = 0;
    let ends = 0;
    for (; ends < mostEnds && hits < enough; ends += 1) {
      const count = unfinishedIn(folder).length;
      const turn = Math.floor(ends / 2);
      await endAt(ends % 2 === 0 ? inRound((turn % 25) / 25) : inWriting(turn % 5, folder), folder, before);
      hits += unfinishedIn(folder).length - count;
      const left = existsSync(join(folder, lockFile)) ? readFileSync(join(folder, lockFile), "utf8") : undefined;
      if (left !== undefined || before === "a lock file") {
        assert.ok(left && texts.includes(left), `End ${ends + 1} left ${left?.length} characters, no whole lock file.`);
      }
    }
    t.diagnostic(`${hits} of ${ends} ends came while the file was written`);
    assert.ok(hits >= enough, `Only ${hits} of ${ends} ends came while the file was written.`);

    const unfinished = unfinishedIn(folder);
    assert.equal((await lockApp(folder)).ok, true);
    assert.equal((await loadApp(folder, { APP__CORE__ENVIRONMENT: "development" })).ok, true);
    assert.deepEqual(unfinishedIn(folder), unfinished);
    rmSync(folder, { recursive: true });
  });
}

test("this one fails on purpose, to show that the check notices it", () => {
  assert.fail("on purpose");
});
