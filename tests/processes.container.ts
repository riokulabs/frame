import "../scripts/check/containers/in-container.ts";
// One start runs four processes behind one port. The container's first process is another program, as with `--init`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isThere } from "./support/dev.ts";
import { ask, so, started } from "./support/processes.ts";

const inTime = { timeout: 50_000 };

test("a stop loses no answer while 32 callers ask without a pause", inTime, async (t) => {
  const { child, ended, processes } = await started(t);
  const answers: string[] = [];
  /** The port stays open for 5 seconds after the signal, so that a proxy in front of the app can notice the stop. */
  let last = Number.POSITIVE_INFINITY;
  const callers = Array.from({ length: 32 }, async () => {
    while (performance.now() < last) {
      answers.push(await ask("/hello"));
    }
  });
  await so({ text: "" }, "all are asking", () => answers.length > 100);
  child.kill("SIGTERM");
  last = performance.now() + 3_000;
  await Promise.all(callers);
  assert.deepEqual([...new Set(answers)], ["hello"]);
  assert.deepEqual(await ended, [0, null]);
  assert.deepEqual(processes.filter(isThere), []);
});

test("what has begun is answered when the first process dies, and then nothing is left", inTime, async (t) => {
  const { app, child, processes } = await started(t);
  const answers = Promise.all(Array.from({ length: 32 }, () => ask("/slow")));
  await so(app, "all have begun", () => app.text.match(/^begun$/gmu)?.length === 32);
  child.kill("SIGKILL");
  assert.deepEqual([...new Set(await answers)], ["slow"]);
  await so(app, "all have ended", () => !processes.some(isThere));
});

test("no line of the log is cut by one of another process", inTime, async (t) => {
  const { app, child, ended } = await started(t);
  const letters = [..."abcdefghijklmnop"];
  assert.deepEqual([...new Set(await Promise.all(letters.map((letter) => ask(`/long/${letter}`))))], ["written"]);
  child.kill("SIGTERM");
  await ended;
  const lines = app.text.split("\n").filter((line) => line.length > 5000);
  assert.equal(lines.length, 16 * 20);
  assert.ok(lines.every((line) => line === line.charAt(0).repeat(9000)));
});
