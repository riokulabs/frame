import assert from "node:assert/strict";
import { test } from "node:test";
import { inWords, startApp } from "@unpublished/kernel";
import { appOf, notStarted, notStopped, withoutPlaces } from "../support/running-apps.ts";

const never = () => new Promise(() => {});
const turn = () => new Promise((resolve) => setImmediate(resolve));
const fix = (doing: string) => `the plugin's author has to take process.exit() out of its ${doing}.`;
const reason = "It ended the process.";
const byNobody = {
  code: "app.uncaught_error",
  message: "Something in the app ended the process.",
  where: [],
  fix: "take process.exit() out of the code of the app and its plugins.",
};

test("RFC 11 rule 38: names the plugin that starts or stops when something ends the process", async () => {
  const starting = startApp(appOf({ survey: { start: never } }));
  assert.deepEqual(starting.endedFromOutside(), [byNobody]); // No plugin has begun yet.
  await turn();
  assert.deepEqual(starting.endedFromOutside(), [notStarted(reason, fix("start"))]);

  const running = startApp(appOf({ survey: { start() {}, stop: never } }));
  assert.equal(await running.running, true);
  assert.deepEqual(running.endedFromOutside(), [byNobody]);
  running.stop();
  await turn();
  assert.deepEqual(running.endedFromOutside(), [notStopped("survey", reason, fix("stop"))]);
  for (const run of [starting, running]) {
    run.stop();
    run.stop();
    await run.ended;
  }
});

test("RFC 11 rule 38: the problems until then come first", async () => {
  const start = () => {
    throw new Error("x");
  };
  const run = startApp(appOf({ mail: { stop: never }, survey: { start } }));
  assert.equal(await run.running, false);
  await turn();
  assert.deepEqual(withoutPlaces(run.endedFromOutside()), [
    notStarted("survey says: x", "correct what survey says, or disable it."),
    notStopped("mail", reason, fix("stop")),
  ]);
  run.stop();
  await run.ended;
});

test("prints a problem that has no place without a line for it", () => {
  assert.equal(
    inWords(byNobody),
    `error app.uncaught_error
  Something in the app ended the process.
  Fix: take process.exit() out of the code of the app and its plugins.
`,
  );
});
