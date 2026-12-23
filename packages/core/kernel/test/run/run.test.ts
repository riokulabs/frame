import assert from "node:assert/strict";
import { type TestContext, test as testWithoutLimit } from "node:test";
import type { PluginCode, PluginContext, RunProblem } from "@unpublished/contracts";
import { startApp } from "@unpublished/kernel";
import { appOf, notStarted, notStopped, placeUnknown, textLeftOut, withoutPlaces } from "../support/running-apps.ts";
import { testClock } from "../support/test-clock.ts";

declare module "@unpublished/contracts" {
  interface Capabilities {
    "run.notify": { send: { input: { text: string }; output: { sent: string } } };
  }
}

const test = (name: string, body: (t: TestContext) => Promise<void>) =>
  testWithoutLimit(name, { timeout: 10_000 }, body);
const never = () => new Promise(() => {});
/** By the clock of the test. */
const short = 40;
const failure = (message: string) => () => {
  throw new Error(message);
};

const services = { "run.notify": { send: async (_: PluginContext, { text }: { text: string }) => ({ sent: text }) } };
const send = async (ctx: PluginContext, text = "x") => (await ctx.use("run.notify").send({ text })).sent;

/** Writes down when each `start` and `stop` is called and has finished. */
function logging(log: string[], name: string): Partial<PluginCode> {
  const step = (what: string) => async () => {
    log.push(`${name} ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
    log.push(`${name} ${what} ends`);
  };
  return { start: step("start"), stop: step("stop") };
}

test("S-014.1 starts one plugin after another, and stops them in reverse", async () => {
  const log: string[] = [];
  const app = appOf({ mail: { services, ...logging(log, "mail") }, plain: {}, survey: logging(log, "survey") });
  const run = startApp(app);
  run.running.then((isRunning) => log.push(`running: ${isRunning}`));
  assert.equal(await run.running, true);
  run.stop();
  assert.deepEqual(await run.ended, []);
  assert.deepEqual(log, [
    ...["mail start", "mail start ends", "survey start", "survey start ends", "running: true"],
    ...["survey stop", "survey stop ends", "mail stop", "mail stop ends"],
  ]);
});

test("S-014.2 a plugin that cannot start ends the app, and only those that are ready are stopped", async (t) => {
  const clock = testClock(t);
  const late = notStarted(
    `It was not ready in time: ${short} milliseconds.`,
    "find out what survey waits for, or disable it.",
  );
  const cases: [start: PluginCode["start"], problem: RunProblem, isAborted: boolean][] = [
    [failure("no template"), notStarted("survey says: no template", "correct what survey says, or disable it."), false],
    [
      () => Promise.reject("no template"),
      notStarted("survey says: no template", "correct what survey says, or disable it."),
      false,
    ],
    [never, late, true],
    [() => clock.compute(short + 1), late, true],
  ];
  for (const [start, problem, isAborted] of cases) {
    const log: string[] = [];
    let signal: AbortSignal | undefined;
    const app = appOf({
      mail: { services, stop: () => log.push("mail stop") },
      survey: {
        start(ctx, given) {
          signal = given;
          return start?.(ctx, given);
        },
        stop: () => log.push("survey stop"),
      },
      zoo: { start: () => log.push("zoo start"), stop: () => log.push("zoo stop") },
    });
    const run = startApp(app, { start: short });
    if (start === never) {
      await clock.endsAfter(run.running, short);
    }
    assert.equal(await run.running, false);
    assert.deepEqual(withoutPlaces(await run.ended), [problem]);
    assert.deepEqual(log, ["mail stop"]);
    assert.equal(signal?.aborted, isAborted);
  }
});

test("S-014.2 the signal of a plugin that is ready is not aborted later", async () => {
  let signal: AbortSignal | undefined;
  const run = startApp(
    appOf({
      mail: {
        start: (_, given) => {
          signal = given;
        },
      },
    }),
  );
  await run.running;
  run.stop();
  await run.ended;
  assert.equal(signal?.aborted, false);
});

test("S-014.2 a stop that fails after a failed start stands second", async () => {
  const app = appOf({ mail: { stop: failure("b") }, survey: { start: failure("a") } });
  const problems = await startApp(app).ended;
  assert.deepEqual(withoutPlaces(problems), [
    notStarted("survey says: a", "correct what survey says, or disable it."),
    notStopped("mail", "mail says: b", "correct what mail says."),
  ]);
  assert.match(problems[0]?.where[0] ?? "", /^survey: file:\/\/.*\/run\.test\.ts:\d+:\d+$/);
});

test("S-014.3 a stop that fails does not keep the next plugin from being stopped", async (t) => {
  const clock = testClock(t);
  const stopped: string[] = [];
  const stopping = (name: string, then: () => unknown): Partial<PluginCode> => ({
    stop() {
      stopped.push(name);
      return then();
    },
  });
  const run = startApp(
    appOf({
      a: stopping("a", () => {}),
      b: stopping("b", never),
      c: stopping("c", () => clock.compute(short + 1)),
      d: stopping("d", failure("x")),
    }),
    { stop: short },
  );
  await run.running;
  run.stop();
  await clock.endsAfter(run.ended, short); // Only b waits.
  const late = `It had not finished in time: ${short} milliseconds.`;
  assert.deepEqual(withoutPlaces(await run.ended), [
    notStopped("d", textLeftOut, "correct what d says."),
    notStopped("c", late, "find out what c waits for."),
    notStopped("b", late, "find out what b waits for."),
  ]);
  assert.deepEqual(stopped, ["d", "c", "b", "a"]);
});

test("S-014.3 a plugin can call its provider while it starts and stops", async () => {
  const answers: string[] = [];
  const call = async (ctx: PluginContext, text: string) => answers.push(await send(ctx, text));
  const run = startApp(
    appOf({ mail: { services, stop() {} }, survey: { start: (ctx) => call(ctx, "a"), stop: (ctx) => call(ctx, "b") } }),
  );
  await run.running;
  run.stop();
  assert.deepEqual(await run.ended, []);
  assert.deepEqual(answers, ["a", "b"]);
});

test("S-014.3 a call to a plugin that was asked to stop is refused, and its own calls still work", async () => {
  const refused = {
    code: "plugin.not_running",
    message: "survey calls run.notify, but mail, which provides it, was asked to stop.",
    fix: "finish such calls before the stop of survey ends.",
  };
  for (const hasStop of [true, false]) {
    let own: string | undefined;
    let during: Promise<unknown> | undefined;
    const app = appOf({
      first: { stop: () => (during = assert.rejects(send(before), refused)) },
      mail: {
        services,
        ...(hasStop
          ? {
              async stop(ctx) {
                own = await send(ctx);
                await assert.rejects(send(before), refused);
              },
            }
          : {}),
      },
      survey: {},
    });
    const before = app.contextOf("survey");
    const client = before.use("run.notify");
    const run = startApp(app);
    await run.running;
    assert.deepEqual(await client.send({ text: "x" }), { sent: "x" });
    run.stop();
    assert.deepEqual(await run.ended, []);
    await during;
    for (const late of [client, before.use("run.notify"), app.contextOf("survey").use("run.notify")]) {
      await assert.rejects(late.send({ text: "x" }), refused);
    }
    assert.equal(own, hasStop ? "x" : undefined);
    assert.equal(await send(app.contextOf("mail")), "x");
  }
});

test("RFC 11 rule 13: an app that is asked to stop while it starts never runs", async () => {
  const log: string[] = [];
  const app = appOf({ mail: logging(log, "mail"), survey: logging(log, "survey") });
  const run = startApp(app);
  run.stop();
  assert.equal(await run.running, false);
  assert.deepEqual(await run.ended, []);
  assert.deepEqual(log, ["mail start", "mail start ends", "mail stop", "mail stop ends"]);
});

test("S-014.4 an error that nobody caught stops the app and is reported", async () => {
  const log: string[] = [];
  const run = startApp(appOf({ mail: { stop: () => log.push("mail stop") } }));
  await run.running;
  run.fail("x");
  assert.deepEqual(await run.ended, [
    {
      code: "app.uncaught_error",
      message: `Nobody caught an error.\n${textLeftOut}`,
      where: [placeUnknown],
      fix: "handle this error where it happens.",
    },
  ]);
  assert.deepEqual(log, ["mail stop"]);
});

test("RFC 11 rule 7: start and stop get the plugin's own context", async () => {
  const seen: PluginContext[] = [];
  const app = appOf({ mail: { services } });
  const own = Object.freeze({ ...app.contextOf("mail") });
  const names: string[] = [];
  const spied = {
    ...app,
    contextOf(name: string) {
      names.push(name);
      return own;
    },
  };
  for (const plugin of spied.plugins) {
    plugin.code = { ...plugin.code, start: (ctx) => seen.push(ctx), stop: (ctx) => seen.push(ctx) };
  }
  const run = startApp(spied);
  await run.running;
  run.stop();
  await run.ended;
  assert.deepEqual([...new Set(names)], ["mail"]);
  assert.ok(seen.length === 2 && seen.every((ctx) => ctx === own));
});
