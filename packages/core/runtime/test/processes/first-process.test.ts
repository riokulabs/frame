// When a process is replaced, and when all of it ends. The processes are no real ones, and the clock is one of the test.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { type TestContext, test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import type { About } from "../../src/observe/observe.ts";
import { FirstProcess, type StartedProcess } from "../../src/processes/first-process.ts";

class Started extends EventEmitter {
  readonly process = { stdout: null, stderr: null, kill: () => this.emit("exit", null, "SIGKILL") };
  /** It stops at once when it is asked to. */
  readonly send = () => this.emit("exit", 0, null);
}

/** Runs two processes. `started` has every one that was ever started, and `after` lets seconds go by. */
function running(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"] });
  const started: Started[] = [];
  const entries: unknown[] = [];
  const log = {
    add: (event: string, { process: number, values }: About = {}) => entries.push([event, number, values]),
  };
  const first = new FirstProcess({ variables: [{}, {}], log }, () => {
    const one = new Started();
    started.push(one);
    return one as unknown as StartedProcess;
  });
  const ended = { code: undefined as number | undefined };
  void first.run().then((code) => {
    ended.code = code;
  });
  return {
    ...{ started, entries, ended },
    async after(seconds: number, each: () => void = () => {}) {
      for (let second = 0; second < seconds; second += 1) {
        t.mock.timers.tick(1_000);
        each();
        await turn();
      }
    },
  };
}
const says = (one: Started | undefined, state: string) => one?.emit("message", { state });

test("an app that ran, and from then on ends before it runs, ends with 1 after a minute, with growing pauses", async (t) => {
  const { started, entries, ended, after } = running(t);
  says(started[0], "running");
  says(started[1], "running");
  started[0]?.emit("exit", 1, null);
  started[1]?.emit("exit", 1, null);
  let known = 2;
  await after(59, () => {
    for (const one of started.slice(known)) {
      known += 1;
      one.emit("exit", 1, null);
    }
  });
  assert.equal(ended.code, undefined);
  const ofFirst = entries.filter((entry) => Array.isArray(entry) && entry[0] === "process.ended" && entry[1] === 1);
  assert.deepEqual(
    ofFirst,
    [0, 1, 2, 4, 8, 16, 30].map((againIn) => ["process.ended", 1, { code: 1, againIn }]),
  );
  await after(4);
  assert.equal(ended.code, 1);
});

test("while the database is away for two minutes, none is replaced and nothing ends", async (t) => {
  const { started, ended, after } = running(t);
  says(started[0], "running");
  const all = () => {
    for (const one of started) {
      says(one, "waiting");
    }
  };
  await after(120, all);
  assert.deepEqual([started.length, ended.code], [2, undefined]);
});
