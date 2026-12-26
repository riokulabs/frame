// What the worker of an app gets for its work at fixed times.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseError, type ScheduleStore } from "@unpublished/database";
import { planOf, scheduleWork } from "../../src/run/schedules.ts";

const app = { jobs: new Map() } as never;
const plan = planOf(app, "1.0.0");

test("(S) whether another server is gone is asked with the time that the signs of this one give, and rows are filled if some may be missing", async () => {
  const asked: number[] = [];
  let filled = 0;
  const answers = ["another", "not done", "done"] as const;
  const store = {
    decide: async (_: unknown, steadyMs: number) => answers[asked.push(steadyMs) - 1],
    fill: async () => {
      filled += 1;
    },
    makeRuns: () => Promise.reject(new DatabaseError("database.conflict", "Another one was faster.")),
  } as unknown as ScheduleStore;
  const signs = { steadyMs: 0 };
  const work = scheduleWork(app, { database: undefined as never, plan, signs }, store);
  for (const steadyMs of [0, 15_000, 61_000]) {
    signs.steadyMs = steadyMs;
    await work.decide(new AbortController().signal);
  }
  assert.deepEqual([asked, filled], [[0, 15_000, 61_000], 1]);
  // Nothing was written, and the next look comes a second later. That is no outage.
  assert.deepEqual(await work.makeRuns(), { made: 0, isMore: false });
});

test("two releases with the same work have plans of their own, and the order of the files changes none", () => {
  const work = (name: string) => [name, { name, schedule: { says: "x" }, runsAs: "robot" }] as const;
  const jobs = (...names: string[]) => ({ jobs: new Map(names.map(work)) }) as never;
  const { id } = planOf(jobs("a.one", "b.two"), "1.0.0");
  assert.match(id, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(planOf(jobs("b.two", "a.one"), "1.0.0").id, id);
  assert.notEqual(planOf(jobs("a.one", "b.two"), "1.0.1").id, id);
});
