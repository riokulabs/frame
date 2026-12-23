import "../scripts/check/containers/in-container.ts";
import assert from "node:assert/strict";
import { fork, type StdioOptions } from "node:child_process";
import { once } from "node:events";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { test } from "node:test";

const program = join(import.meta.dirname, "log/program.ts");
type State = { isClosed: boolean; dropped: number; hasGoneOn: boolean; endMs: number };

/** Starts the program, with `output` as its standard output. */
async function begin(output: "pipe" | number) {
  const stdio: StdioOptions = ["ignore", output, "pipe", "ipc"];
  const child = fork(program, { stdio });
  const errors = text(child.stderr ?? assert.fail());
  const closed = once(child, "close");
  await once(child, "message");
  const order = async (what: { add?: number; end?: true }): Promise<State> => {
    child.send(what);
    const [answer] = await once(child, "message");
    return answer;
  };
  const end = async () => {
    const { endMs } = await order({ end: true });
    assert.equal((await closed)[0], 0);
    assert.equal(await errors, "");
    return endMs;
  };
  return { child, order, end, stdout: child.stdout };
}
const entriesIn = (written: string) =>
  written
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));
const countOf = (entries: { event: string; values?: { dropped: number } }[]) => ({
  arrived: entries.filter(({ event }) => event !== "log.missing").length,
  gaps: entries.flatMap(({ event, values }) => (event === "log.missing" ? [values?.dropped ?? 0] : [])),
});

test("RFC 30 rules 20 and 21: a reader that stands still does not hold up the app, and hears what it missed", async () => {
  const { order, end, stdout } = await begin("pipe");
  const { hasGoneOn, dropped, isClosed } = await order({ add: 10_000 });
  assert.deepEqual([hasGoneOn, isClosed], [true, false]);
  assert.ok(dropped > 0);
  const written = text(stdout ?? assert.fail()); // Now it reads.
  while ((await order({})).dropped > 0) {}
  assert.equal((await order({ add: 10 })).dropped, 0);
  await end();
  const { arrived, gaps } = countOf(entriesIn(await written));
  assert.deepEqual([arrived + dropped, gaps], [10_010, [dropped]]);
});

test("RFC 30 rule 22: the end has 1 second, also when the reader stands still", async () => {
  const { child, order, stdout } = await begin("pipe");
  await order({ add: 1_000 });
  const { endMs } = await order({ end: true });
  assert.ok(endMs > 900 && endMs < 3_000, `${endMs} milliseconds`);
  const [code] = child.exitCode === null ? await once(child, "exit") : [child.exitCode];
  assert.equal(code, 0);
  stdout?.destroy();
});

test("RFC 30 rule 23: the app goes on when standard output is closed", async () => {
  const { order, end, stdout } = await begin("pipe");
  stdout?.destroy();
  await order({ add: 1 });
  const state = await order({ add: 1_000 });
  assert.deepEqual([state.isClosed, state.hasGoneOn], [true, true]);
  await end();
});

test("RFC 30 rule 23: when a full disk has space again, the next entries are there", async () => {
  const folder = mkdtempSync("/dev/shm/log-");
  const output = openSync(join(folder, "log"), "w");
  const { order, end } = await begin(output);
  await order({ add: 1 });
  const filler = openSync(join(folder, "filler"), "w");
  try {
    for (;;) {
      writeSync(filler, Buffer.alloc(4_096));
    }
  } catch {} // Full.
  // Fills the last part of its own page first.
  assert.ok((await order({ add: 10 })).dropped > 0);
  closeSync(filler);
  rmSync(join(folder, "filler"));
  assert.equal((await order({ add: 2 })).dropped, 0);
  await end();
  const lines = readFileSync(join(folder, "log"), "utf8").split("\n");
  const whole = lines.filter((line) => line.endsWith("}"));
  const { arrived, gaps } = countOf(entriesIn(whole.join("\n")));
  // Node.js does not tell when a disk takes only the beginning of a line. So one of the 13 can be missing without a word.
  const cut = lines.filter((line) => line !== "" && !line.endsWith("}")).length;
  assert.ok(cut <= 1);
  assert.equal(gaps.length, 1);
  assert.equal(arrived + (gaps[0] ?? 0) + cut, 13);
  closeSync(output);
  rmSync(folder, { recursive: true });
});
