import assert from "node:assert/strict";
import { test as testWithoutLimit } from "node:test";
import type { AppRun, PluginCode, RunProblem } from "@unpublished/contracts";
import { type RunLimits, startApp } from "@unpublished/kernel";
import { appOf, notStarted, notStopped, placeUnknown, textLeftOut, withoutPlaces } from "../support/running-apps.ts";

const test = (name: string, body: () => Promise<void>) => testWithoutLimit(name, { timeout: 10_000 }, body);
const never = () => new Promise(() => {});
/** What is too late never ends. Every other limit is far longer than a test may take. */
const short = 40;
const long = 20_000;
const limits: RunLimits = { start: long, stop: long, wholeStop: long, afterError: long };
const turn = () => new Promise((resolve) => setImmediate(resolve));

const cutOff = (plugin: string) =>
  notStopped(
    plugin,
    "It had not finished in time: the time for the whole stop was over.",
    `find out what ${plugin} waits for.`,
  );
const notAsked = (plugin: string, ...slow: string[]) =>
  notStopped(
    plugin,
    "It was not asked: the time for the whole stop was over.",
    `find out what took the time in ${slow.join(", ")}.`,
  );
const notReady = notStarted("It was not ready when the stop ended.", "find out what survey waits for, or disable it.");
const uncaught = (text: string, where: string[]): RunProblem => ({
  code: "app.uncaught_error",
  message: `Nobody caught an error.\n${text}`,
  where,
  fix: "handle this error where it happens.",
});
/** The app had run, so the text is left out. */
const uncaughtLater = (more = "") => uncaught(textLeftOut + more, [placeUnknown]);

test("S-014.4 a whole stop ends at its limit, and names each plugin that was not asked", async () => {
  const names = Array.from({ length: 20 }, (_, index) => `p${String(index + 1).padStart(2, "0")}`);
  const app = appOf(Object.fromEntries(names.map((name) => [name, name === "p10" ? {} : { stop: never }])));
  const run = startApp(app, { ...limits, wholeStop: short });
  await run.running;
  run.stop();
  assert.deepEqual(await run.ended, [
    cutOff("p20"),
    ...names
      .slice(0, 19)
      .reverse()
      .filter((name) => name !== "p10")
      .map((name) => notAsked(name, "p20")),
  ]);
});

test("S-014.4 a stop that never pauses uses up the time as well", async () => {
  const asked: string[] = [];
  const compute = () => {
    const start = performance.now();
    while (performance.now() - start < 2 * short);
  };
  const app = appOf({ a: { stop: () => asked.push("a") }, b: {}, c: { stop: compute } });
  const run = startApp(app, { ...limits, wholeStop: short });
  await run.running;
  run.stop();
  assert.deepEqual(await run.ended, [cutOff("c"), notAsked("a", "c")]);
  assert.deepEqual(asked, []);
});

/** Each with a `mail` that never stops. The second stop comes when the first one is under way. */
const secondStops: [
  when: string,
  survey: Partial<PluginCode>,
  first: (run: AppRun) => unknown,
  problems: RunProblem[],
][] = [
  ["a stop", {}, (run) => run.stop(), [cutOff("mail")]],
  [
    "a stop while a plugin starts",
    { start: never, stop: () => assert.fail("survey was never ready") },
    (run) => run.stop(),
    [notReady, notAsked("mail", "survey")],
  ],
  [
    "a failed start",
    { start: () => Promise.reject("x") },
    () => {},
    [notStarted("survey says: x", "correct what survey says, or disable it."), cutOff("mail")],
  ],
  ["an error that nobody caught", {}, (run) => run.fail("x"), [uncaughtLater(), cutOff("mail")]],
];
for (const [when, survey, first, problems] of secondStops) {
  test(`S-014.4 a second stop ends ${when} at once, and one after the end changes nothing`, async () => {
    const run = startApp(appOf({ mail: { stop: never }, survey }), limits);
    await turn();
    first(run);
    await turn();
    run.stop();
    assert.deepEqual(await run.ended, problems);
    run.stop();
    run.fail("too late");
    await turn();
    assert.deepEqual(await run.ended, problems);
  });
}

test("S-014.4 two stops at once ask no plugin", async () => {
  const run = startApp(appOf({ mail: { stop: () => assert.fail("mail was asked") } }), limits);
  await run.running;
  run.stop();
  run.stop();
  assert.deepEqual(await run.ended, [
    notStopped(
      "mail",
      "It was not asked: the time for the whole stop was over.",
      "ask only once, and wait for the end.",
    ),
  ]);
});

test("S-014.4 a stop while a plugin starts aborts its signal and waits for it", async () => {
  const aborted = (signal: AbortSignal) => new Promise((resolve) => signal.addEventListener("abort", resolve));
  const cases: [start: PluginCode["start"], stopped: string[], problems: RunProblem[]][] = [
    [(_, signal) => aborted(signal), ["survey", "mail"], []],
    [
      async (_, signal) => {
        await aborted(signal);
        throw new Error("given up");
      },
      ["mail"],
      [],
    ],
    [
      never,
      ["mail"],
      [
        notStarted(
          `It was not ready in time: ${short} milliseconds.`,
          "find out what survey waits for, or disable it.",
        ),
      ],
    ],
  ];
  for (const [start, stopped, problems] of cases) {
    const log: string[] = [];
    const app = appOf({
      mail: { stop: () => log.push("mail") },
      survey: { ...(start && { start }), stop: () => log.push("survey") },
      zoo: { start: () => log.push("zoo starts") },
    });
    const run = startApp(app, { ...limits, start: start === never ? short : long });
    await turn();
    assert.deepEqual(log, []);
    run.stop();
    assert.equal(await run.running, false);
    assert.deepEqual(withoutPlaces(await run.ended), problems);
    assert.deepEqual(log, stopped);
  }
});

const errors: [when: string, survey: Partial<PluginCode>, before: (run: AppRun) => unknown, problems: RunProblem[]][] =
  [
    [
      "while a plugin starts",
      { start: never },
      () => {},
      [uncaught("the error says: x", []), notReady, notAsked("mail", "survey")],
    ],
    ["while the app runs", {}, () => {}, [uncaughtLater(), cutOff("mail")]],
    ["while the app stops", {}, (run) => run.stop(), [uncaughtLater(), cutOff("mail")]],
  ];
for (const [when, survey, before, problems] of errors) {
  test(`S-014.4 an error that nobody caught ${when} leaves only the shorter time`, async () => {
    const run = startApp(appOf({ mail: { stop: never }, survey }), { ...limits, afterError: short });
    await turn();
    before(run);
    await turn();
    run.fail("x");
    assert.deepEqual(await run.ended, problems);
    assert.equal(await run.running, when !== "while a plugin starts");
  });
}

test("S-014.4 an error that nobody caught gives no more time to a stop that has less", async () => {
  const run = startApp(appOf({ mail: { stop: never } }), { ...limits, wholeStop: short });
  await run.running;
  run.stop();
  run.fail("x");
  assert.deepEqual(await run.ended, [uncaughtLater(), cutOff("mail")]);
});

test("S-014.4 counts more errors that nobody caught", async () => {
  for (const [count, more] of [
    [1, "\nWhile the app stopped, nobody caught 1 more."],
    [2, "\nWhile the app stopped, nobody caught 2 more."],
  ] as const) {
    let run: AppRun | undefined;
    const app = appOf({
      mail: {
        stop() {
          for (let index = 0; index < count; index += 1) {
            run?.fail(`secret ${index}`);
          }
          throw "y";
        },
      },
    });
    run = startApp(app, limits);
    await run.running;
    run.fail("x");
    assert.deepEqual(await run.ended, [
      uncaughtLater(more),
      { ...notStopped("mail", textLeftOut, "correct what mail says."), where: [`mail: ${placeUnknown}`] },
    ]);
  }
});

test("S-014.4 leaves no timer behind, which would keep the process alive", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
  const before = timers();
  const run = startApp(appOf({ mail: { start() {}, stop() {} } }), limits);
  await run.running;
  run.stop();
  await run.ended;
  assert.equal(timers(), before);
});
