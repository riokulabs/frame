// What the report says of a server that cannot stop (RFC 11 rule 19).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AppRun, RunProblem } from "@unpublished/contracts";
import { type StopServer, startApp } from "@unpublished/kernel";
import { appOf, placeUnknown, textLeftOut } from "../support/running-apps.ts";
import { testClock } from "../support/test-clock.ts";

const inTime = { timeout: 5_000 };
const never = () => new Promise<void>(() => {});
const turn = () => new Promise((resolve) => setImmediate(resolve));

const serverFailed: RunProblem = {
  code: "server.stop_failed",
  message: `The server could not stop.\n${textLeftOut}`,
  where: [placeUnknown],
  fix: "find out what the server waits for or says.",
};
const uncaught: RunProblem = {
  code: "app.uncaught_error",
  message: `Nobody caught an error.\n${textLeftOut}`,
  where: [placeUnknown],
  fix: "handle this error where it happens.",
};

async function runningWith(server: StopServer, stop: () => unknown = () => {}): Promise<AppRun> {
  const run = startApp(appOf({ mail: { stop } }), {}, server);
  await run.running;
  return run;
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
    const mailStops = t.mock.fn();
    const run = await runningWith(server, mailStops);
    run.stop();
    assert.deepEqual(await run.ended, [serverFailed]);
    assert.equal(mailStops.mock.callCount(), 1);
  }
  // Both answers of one server fail, and it is one problem.
  const run = await runningWith(async (how) => {
    await turn();
    throw new Error(how);
  }, turn);
  run.stop();
  run.fail("x");
  assert.deepEqual(await run.ended, [uncaught, serverFailed]);
  await turn();
  assert.equal(uncaughtHere.mock.callCount(), 0);
});

for (const throwing of ["asked", "failed"]) {
  test(`RFC 11 rule 19: a server that throws at "${throwing}" and is late too is named once`, inTime, async (t) => {
    const run = await runningWith((how) => (how === throwing ? Promise.reject(new Error(how)) : never()));
    const clock = testClock(t);
    run.stop();
    run.fail("x");
    await clock.endsAfter(run.ended, 4_000);
    const named = (await run.ended).filter(({ code }) => code === "server.stop_failed");
    assert.deepEqual(named, [serverFailed]);
  });
}

test("RFC 11 rule 19: what fails because a second stop breaks it off is no problem", inTime, async () => {
  const broken = Promise.withResolvers<void>();
  const servers: StopServer[] = [
    (how) => {
      if (how === "now") {
        broken.reject(new Error("aborted"));
        return Promise.resolve();
      }
      return broken.promise;
    },
    (how) => {
      if (how === "now") {
        throw new Error("aborted");
      }
      return never();
    },
  ];
  for (const server of servers) {
    const run = await runningWith(server);
    run.stop();
    await turn();
    run.stop();
    assert.deepEqual(
      (await run.ended).map(({ code }) => code),
      ["plugin.stop_failed"],
    );
  }
});

test("RFC 11 rule 19: an error of the server from before a second stop stays", inTime, async () => {
  const run = await runningWith(() => Promise.reject(new Error("no socket")), never);
  run.stop();
  await turn();
  run.stop();
  const [first, ...others] = await run.ended;
  assert.deepEqual(first, serverFailed);
  assert.deepEqual(
    others.map(({ code }) => code),
    ["plugin.stop_failed"],
  );
});
