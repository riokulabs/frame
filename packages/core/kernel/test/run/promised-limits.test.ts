import assert from "node:assert/strict";
import { test } from "node:test";
import { startApp } from "@unpublished/kernel";
import { appOf, notStarted, notStopped } from "../support/running-apps.ts";
import { testClock } from "../support/test-clock.ts";

// No limit is given anywhere in this file.
const inTime = { timeout: 30_000 };
const never = () => new Promise(() => {});
const notReady = [
  notStarted("It was not ready in time: 10000 milliseconds.", "find out what survey waits for, or disable it."),
];

test("S-014.2 the start of a plugin has 10 seconds", inTime, async (t) => {
  const clock = testClock(t);
  const run = startApp(appOf({ survey: { start: never } }));
  await clock.timerIsSet;
  await clock.endsAfter(run.ended, 10_000);
  assert.deepEqual(await run.ended, notReady);
});

test("S-014.2 a start that never pauses has 10 seconds as well", inTime, async (t) => {
  const clock = testClock(t);
  for (const [computed, problems] of [
    [10_000, []],
    [10_001, notReady],
  ] as const) {
    const run = startApp(appOf({ survey: { start: () => clock.compute(computed) } }));
    await Promise.race([run.running, run.ended]);
    run.stop();
    assert.deepEqual(await run.ended, problems, `${computed} milliseconds`);
  }
});

test("S-014.3 the stop of a plugin has 5 seconds", inTime, async (t) => {
  const run = startApp(appOf({ survey: { stop: never } }));
  await run.running;
  const clock = testClock(t);
  run.stop();
  await clock.endsAfter(run.ended, 5_000);
  assert.deepEqual(await run.ended, [
    notStopped("survey", "It had not finished in time: 5000 milliseconds.", "find out what survey waits for."),
  ]);
});
