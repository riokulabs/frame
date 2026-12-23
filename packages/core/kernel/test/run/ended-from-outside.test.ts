import assert from "node:assert/strict";
import { test } from "node:test";
import { inWords, startApp } from "@unpublished/kernel";
import { appOf, notStarted, withoutPlaces } from "../support/running-apps.ts";

const never = () => new Promise(() => {});
const turn = () => new Promise((resolve) => setImmediate(resolve));
const ended = "Something ended the process. Any code in it can have done that.";
const byNobody = {
  code: "app.uncaught_error",
  message: ended,
  where: [],
  fix: "look for process.exit() in the app and in every plugin, and take it out.",
};
const during = (step: string) => ({ ...byNobody, message: `${ended}\n${step}` });

test("RFC 11 rule 38: says which plugin was starting or being stopped, and blames nobody", async () => {
  const starting = startApp(appOf({ survey: { start: never } }));
  assert.deepEqual(starting.endedFromOutside(), [byNobody]); // No plugin has begun yet.
  await turn();
  assert.deepEqual(starting.endedFromOutside(), [during("At that moment, survey was starting.")]);

  const running = startApp(appOf({ survey: { start() {}, stop: never } }));
  assert.equal(await running.running, true);
  assert.deepEqual(running.endedFromOutside(), [byNobody]);
  running.stop();
  await turn();
  assert.deepEqual(running.endedFromOutside(), [during("At that moment, survey was being stopped.")]);
  for (const run of [starting, running]) {
    run.stop();
    run.stop();
    await run.ended;
  }
});

test("RFC 11 rule 38: the name of a plugin cannot start a line of its own", async () => {
  const run = startApp(appOf({ "sur\nvey": { start: never } }));
  await turn();
  assert.deepEqual(run.endedFromOutside(), [during('At that moment, "sur\\nvey" was starting.')]);
  run.stop();
  run.stop();
  await run.ended;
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
    during("At that moment, mail was being stopped."),
  ]);
  run.stop();
  await run.ended;
});

test("prints a problem that has no place without a line for it", () => {
  assert.equal(
    inWords(byNobody),
    `error app.uncaught_error
  Something ended the process. Any code in it can have done that.
  Fix: look for process.exit() in the app and in every plugin, and take it out.
`,
  );
});
