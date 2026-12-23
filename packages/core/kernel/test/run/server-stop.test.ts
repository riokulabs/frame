import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppRun, PluginContext, RunProblem } from "@unpublished/contracts";
import { type StopServer, startApp } from "@unpublished/kernel";
import { appOf, notStarted, notStopped, placeUnknown, textLeftOut } from "../support/running-apps.ts";
import { testClock } from "../support/test-clock.ts";

declare module "@unpublished/contracts" {
  interface Capabilities {
    "run.notify": { send: { input: { text: string }; output: { sent: string } } };
  }
}

const inTime = { timeout: 5_000 };
const never = () => new Promise<void>(() => {});
const seconds = (count: number) => () => new Promise<void>((resolve) => setTimeout(resolve, count * 1000));
const turn = () => new Promise((resolve) => setImmediate(resolve));

const serverFailed = (reason: string, where: string[] = []): RunProblem => ({
  code: "server.stop_failed",
  message: `The server could not stop.\n${reason}`,
  where,
  fix: "find out what the server waits for or says.",
});
const serverLate = serverFailed("It had not finished when the stop ended.");
const uncaught = (more = ""): RunProblem => ({
  code: "app.uncaught_error",
  message: `Nobody caught an error.\n${textLeftOut}${more}`,
  where: [placeUnknown],
  fix: "handle this error where it happens.",
});
const cutOff = notStopped(
  "mail",
  "It had not finished in time: the time for the whole stop was over.",
  "find out what mail waits for.",
);

/** An app that runs, with what its server is told and when `mail` is asked to stop. */
async function runningWith(server: StopServer, stop: () => unknown = () => {}) {
  const log: string[] = [];
  const mail = {
    stop() {
      log.push("mail");
      return stop();
    },
  };
  const run = startApp(appOf({ mail }), {}, (how) => {
    log.push(how);
    return server(how);
  });
  await run.running;
  assert.equal(log.length, 0);
  return { run, log };
}

test("RFC 36 rule 37: the plugins are stopped as soon as the server has finished", inTime, async (t) => {
  const { run, log } = await runningWith(seconds(12), seconds(4));
  const clock = testClock(t);
  run.stop();
  assert.deepEqual(log, ["asked"]); // At once, and not only after a turn.
  await clock.endsAfter(run.ended, 16_000);
  assert.deepEqual(log, ["asked", "mail"]);
  assert.deepEqual(await run.ended, []);
});

test("RFC 36 rule 37: a server that has finished at once holds up nothing", inTime, async () => {
  const { run, log } = await runningWith(async () => {});
  run.stop();
  assert.deepEqual(await run.ended, []);
  run.stop();
  run.fail("too late");
  assert.deepEqual(log, ["asked", "mail"]); // Nothing reaches it after the end.
});

test("RFC 36 rule 37: after 30 seconds the plugins are asked, whatever the server does", inTime, async (t) => {
  const { run, log } = await runningWith(never, seconds(4));
  const clock = testClock(t);
  run.stop();
  await clock.endsAfter(run.ended, 34_000);
  assert.deepEqual(log, ["asked", "mail"]);
  assert.deepEqual(await run.ended, [serverLate]);
});

test("RFC 36 rule 37: a server that ends a little after its 30 seconds is no problem", inTime, async (t) => {
  const { run } = await runningWith(seconds(31), seconds(4));
  const clock = testClock(t);
  run.stop();
  await clock.endsAfter(run.ended, 34_000);
  assert.deepEqual(await run.ended, []);
});

test("RFC 11 rule 18: the whole stop has 40 seconds, with the time of the server", inTime, async (t) => {
  const names = ["a", "b", "c", "d"];
  const run = startApp(appOf(Object.fromEntries(names.map((name) => [name, { stop: seconds(4) }]))), {}, never);
  await run.running;
  const clock = testClock(t);
  run.stop();
  await clock.endsAfter(run.ended, 40_000);
  const over = "the time for the whole stop was over.";
  assert.deepEqual(await run.ended, [
    notStopped("b", `It had not finished in time: ${over}`, "find out what b waits for."),
    notStopped("a", `It was not asked: ${over}`, "find out what took the time in d, c, b."),
    serverLate,
  ]);
});

test("RFC 36 rule 39: after an error that nobody caught, the server has 3 of the 5 seconds", inTime, async (t) => {
  const { run, log } = await runningWith(never, never);
  const clock = testClock(t);
  run.fail("x");
  assert.deepEqual(log, ["failed"]);
  setTimeout(() => log.push("before 3 seconds"), 2_999);
  await clock.endsAfter(run.ended, 5_000);
  assert.deepEqual(log, ["failed", "before 3 seconds", "mail"]);
  assert.deepEqual(await run.ended, [uncaught(), cutOff, serverLate]);
});

test("RFC 36 rule 39: errors while the server stops leave 5 seconds, and it is told once", inTime, async (t) => {
  const { run, log } = await runningWith(never, seconds(1));
  const clock = testClock(t);
  run.stop();
  setTimeout(() => {
    run.fail("x");
    run.fail("y");
  }, 10_000);
  await clock.endsAfter(run.ended, 14_000);
  assert.deepEqual(log, ["asked", "failed", "mail"]);
  assert.deepEqual(await run.ended, [uncaught("\nWhile the app stopped, nobody caught 1 more."), serverLate]);
});

test(
  "RFC 36 rule 39: what the server still finishes is waited for, whatever it says to the error",
  inTime,
  async (t) => {
    const { run } = await runningWith((how) => (how === "asked" ? seconds(3)() : Promise.resolve()), seconds(1));
    const clock = testClock(t);
    run.stop();
    setTimeout(() => run.fail("x"), 1_000);
    await clock.endsAfter(run.ended, 4_000);
  },
);

test("RFC 36 rule 39: an error gives the server no more time than it had", inTime, async (t) => {
  const { run } = await runningWith(never, seconds(1));
  const clock = testClock(t);
  run.stop();
  setTimeout(() => run.fail("x"), 29_000);
  await clock.endsAfter(run.ended, 31_000);
});

const firsts: [first: string, begin: (run: AppRun) => void, told: string, problems: RunProblem[]][] = [
  ["a stop", (run) => run.stop(), "asked", []],
  ["an error", (run) => run.fail("x"), "failed", [uncaught()]],
];
for (const [first, begin, told, problems] of firsts) {
  test(`RFC 36 rule 40: a second stop after ${first} breaks off the server at once`, inTime, async () => {
    const { run, log } = await runningWith(never);
    begin(run);
    await turn();
    run.stop();
    assert.deepEqual(log, [told, "now"]);
    const notAsked = "It was not asked: the time for the whole stop was over.";
    const all = [...problems, notStopped("mail", notAsked, "ask only once, and wait for the end.")];
    assert.deepEqual(await run.ended, all);
    run.stop();
    run.fail("too late");
    await turn();
    assert.deepEqual(log, [told, "now"]); // Nothing reaches it after the end.
    assert.deepEqual(await run.ended, all);
  });
}

test("a server that throws or refuses is a problem of the stop, and the plugins are stopped", inTime, async (t) => {
  const uncaughtHere = t.mock.fn();
  process.on("unhandledRejection", uncaughtHere);
  t.after(() => process.off("unhandledRejection", uncaughtHere));
  const failing: StopServer[] = [
    () => {
      throw new Error("no socket");
    },
    () => Promise.reject(new Error("no socket")),
  ];
  for (const server of failing) {
    const { run, log } = await runningWith(server);
    run.stop();
    assert.deepEqual(await run.ended, [serverFailed(textLeftOut, [placeUnknown])]);
    assert.deepEqual(log, ["asked", "mail"]);
  }
  // Both answers of one server fail, and it is one problem.
  const { run } = await runningWith(async (how) => {
    await turn();
    throw new Error(how);
  }, turn);
  run.stop();
  run.fail("x");
  assert.deepEqual(await run.ended, [uncaught(), serverFailed(textLeftOut, [placeUnknown])]);
  await turn();
  assert.equal(uncaughtHere.mock.callCount(), 0);
});

test("a stop while a plugin starts waits for it and for the server, and then stops the plugins", inTime, async () => {
  const log: string[] = [];
  const start = Promise.withResolvers<void>();
  const server = Promise.withResolvers<void>();
  const app = appOf({
    mail: { stop: () => log.push("mail") },
    survey: { start: () => start.promise, stop: () => log.push("survey") },
  });
  const run = startApp(app, {}, (how) => {
    log.push(how);
    return server.promise;
  });
  await turn();
  run.stop();
  assert.deepEqual(log, ["asked"]);
  start.resolve();
  assert.equal(await run.running, false);
  await turn();
  assert.deepEqual(log, ["asked"]);
  server.resolve();
  assert.deepEqual(await run.ended, []);
  assert.deepEqual(log, ["asked", "survey", "mail"]);
});

test("after a failed start, the server is waited for before the others are stopped", inTime, async () => {
  const log: string[] = [];
  const server = Promise.withResolvers<void>();
  const app = appOf({ mail: { stop: () => log.push("mail") }, survey: { start: () => Promise.reject("x") } });
  const run = startApp(app, {}, (how) => {
    log.push(how);
    return server.promise;
  });
  assert.equal(await run.running, false);
  await turn();
  assert.deepEqual(log, ["asked"]);
  server.resolve();
  assert.deepEqual(await run.ended, [notStarted("survey says: x", "correct what survey says, or disable it.")]);
  assert.deepEqual(log, ["asked", "mail"]);
});

test("while the server finishes, the services of the plugins still answer", inTime, async () => {
  let ctx: PluginContext | undefined;
  const services = {
    "run.notify": { send: async (_: PluginContext, { text }: { text: string }) => ({ sent: text }) },
  };
  const survey = {
    start(own: PluginContext) {
      ctx = own;
    },
  };
  const sent: unknown[] = [];
  const run = startApp(appOf({ mail: { services, stop() {} }, survey }), {}, async () => {
    await turn();
    sent.push(await ctx?.use("run.notify").send({ text: "late" }));
  });
  await run.running;
  run.stop();
  assert.deepEqual(await run.ended, []);
  assert.deepEqual(sent, [{ sent: "late" }]);
});

test("leaves no timer behind, which would keep the process alive", inTime, async () => {
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
  const before = timers();
  for (const server of [async () => {}, never]) {
    const { run } = await runningWith(server);
    run.stop();
    await turn();
    run.stop();
    await run.ended;
    assert.equal(timers(), before);
  }
});
