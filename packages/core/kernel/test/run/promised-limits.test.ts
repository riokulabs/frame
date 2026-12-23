import assert from "node:assert/strict";
import { test } from "node:test";
import { startApp } from "@unpublished/kernel";
import { appOf, notStarted, notStopped, placeUnknown, textLeftOut } from "../support/running-apps.ts";
import { testClock } from "../support/test-clock.ts";

// No limit is given anywhere in this file.
const inTime = { timeout: 30_000 };
const never = () => new Promise(() => {});
const seconds = (count: number) => () => new Promise((resolve) => setTimeout(resolve, count * 1000));
const cutOff = (plugin: string) =>
  notStopped(
    plugin,
    "It had not finished in time: the time for the whole stop was over.",
    `find out what ${plugin} waits for.`,
  );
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

test("S-014.4 a whole stop has 40 seconds", inTime, async (t) => {
  const names = Array.from({ length: 20 }, (_, index) => `p${String(20 - index).padStart(2, "0")}`);
  const run = startApp(appOf(Object.fromEntries(names.toReversed().map((name) => [name, { stop: seconds(4) }]))));
  await run.running;
  const clock = testClock(t);
  run.stop();
  await clock.endsAfter(run.ended, 40_000);
  const took = names.slice(0, 10).join(", ");
  assert.deepEqual(await run.ended, [
    cutOff("p11"),
    ...names
      .slice(10)
      .map((name) =>
        notStopped(
          name,
          "It was not asked: the time for the whole stop was over.",
          `find out what took the time in ${took}.`,
        ),
      ),
  ]);
});

test("S-014.4 a stop after an error that nobody caught has 5 seconds for all plugins", inTime, async (t) => {
  const run = startApp(appOf({ mail: { stop: seconds(3) }, survey: { stop: seconds(3) } }));
  await run.running;
  const clock = testClock(t);
  run.fail(new Error("x"));
  await clock.endsAfter(run.ended, 5_000);
  assert.deepEqual(await run.ended, [
    {
      code: "app.uncaught_error",
      message: `Nobody caught an error.\n${textLeftOut}`,
      where: [placeUnknown],
      fix: "handle this error where it happens.",
    },
    cutOff("mail"),
  ]);
});
