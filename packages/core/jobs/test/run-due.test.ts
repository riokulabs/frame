// Running all that is due, one job after another, as a test of an app does it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { RefusedByCode } from "@unpublished/contracts";
import { DatabaseError, type TakenJob } from "@unpublished/database";
import { JobEnded, NotYetPossible, runDueJobs, type SaveEnd } from "@unpublished/jobs";
import { MemoryJobs } from "./support/memory-jobs.ts";

type Code = (job: TakenJob, signal: AbortSignal) => unknown;
const minute = 60_000;

/** By the name of each job, what its code does. */
function desk(codes: Readonly<Record<string, Code>>, { tries = 3, limitMs = 1_000, before = () => {} } = {}) {
  const store = new MemoryJobs();
  const ran: string[] = [];
  const settle = (afterMs = 0) => {
    store.now += afterMs;
    return runDueJobs({
      store,
      limitMs,
      jobs: new Map(Object.keys(codes).map((name) => [name, { until: { tries } }])),
      async run(job, signal, begins) {
        before();
        begins();
        ran.push(`${job.name} ${job.id} ${job.try}`);
        const save = await codes[job.name]?.(job, signal);
        return typeof save === "function" ? (save as SaveEnd) : undefined;
      },
    });
  };
  return { store, ran, settle };
}
const about = (name: string, id: string) => ({ job: name, id, workspace: id.slice(0, 1) });

test("every due job runs once, company by company, with those that a job enqueues, and nothing is left to tell", async () => {
  const { store, ran, settle } = desk({
    first: ({ workspaceId }) => store.add(workspaceId, 1, "second"),
    second: () => {},
  });
  store.add("b", 1, "first");
  store.add("a", 2, "first");
  assert.deepEqual(await settle(), []);
  const inOrder = ["first a-2 1", "first a-3 1", "second a-4 1", "second a-5 1", "first b-1 1", "second b-6 1"];
  assert.deepEqual(ran, inOrder);
  assert.deepEqual([await settle(), ran.length, store.rows], [[], 6, []]);
});

test("an end that cannot be saved is given too: a hidden record is tried again, and too many jobs have failed", async () => {
  const { store, ran, settle } = desk({
    fine: (job) => async () => {
      store.add(job.workspaceId, 1, "next");
      return store.done(job);
    },
    next: () => {},
    hidden: () => () => Promise.reject(new NotYetPossible("data.not_found", "It has gone.")),
    many: () => () => Promise.reject(new JobEnded("job.too_many", "Too many.")),
  });
  for (const name of ["fine", "hidden", "many"]) {
    store.add("a", 1, name);
  }
  const left = (await settle()).map(({ job, state, code }) => [job, state, code]);
  assert.deepEqual(left, [
    ["hidden", "waiting", "data.not_found"],
    ["many", "failed", "job.too_many"],
  ]);
  assert.ok(ran.includes("next a-4 1"));
});

test("each job that went wrong is given as it stands at the end, and the others run all the same", async () => {
  const thrown = new Error("Once.");
  const refused = new RefusedByCode("Not this one.");
  const ended = new JobEnded("job.given_up", "Enough.");
  const { store, settle } = desk({
    once: (job) => (job.try === 1 ? Promise.reject(thrown) : undefined),
    always: () => Promise.reject(thrown),
    refuses: () => Promise.reject(refused),
    ends: () => Promise.reject(ended),
    fine: () => {},
  });
  for (const name of ["once", "always", "gone", "refuses", "ends", "fine"]) {
    store.add("a", 1, name);
  }
  const [once, always] = [about("once", "a-1"), about("always", "a-2")];
  const waits = { state: "waiting", code: "job.failed", error: thrown } as const;
  const found = await settle();
  assert.deepEqual(found, [
    { ...once, ...waits, tries: 1 },
    { ...always, ...waits, tries: 1 },
    { ...about("gone", "a-3"), state: "waiting", tries: 0, code: "job.unknown" },
    { ...about("refuses", "a-4"), state: "failed", tries: 1, code: "action.refused", error: refused },
    { ...about("ends", "a-5"), state: "failed", tries: 1, code: "job.given_up", error: ended },
  ]);
  assert.equal(found[0]?.error, thrown);
  // Nothing is due, so nothing is told a second time.
  assert.deepEqual(await settle(4_999), []);
  // The second try is due after 5 seconds, and the third 10 seconds later. Only what is still wrong is told.
  assert.deepEqual(await settle(1), [{ ...always, ...waits, tries: 2 }]);
  const last = await settle(10_000);
  assert.deepEqual(last, [{ ...always, ...waits, state: "failed", tries: 3 }]);
  assert.deepEqual(await settle(5 * minute), [
    { ...about("gone", "a-3"), state: "waiting", tries: 0, code: "job.unknown" },
  ]);
});

test("without a connection it was no try, and an error before the code is told like one of it", async () => {
  const busy = new DatabaseError("database.busy", "No connection is free.");
  const { store, settle } = desk({ fine: () => {} }, { before: () => assert.fail(busy) });
  store.add("a", 1, "fine");
  const waits = { ...about("fine", "a-1"), state: "waiting", tries: 0, code: "database.busy", error: busy };
  assert.deepEqual(await settle(), [waits]);
});

test("it never hangs: a job that does not end, and one that enqueues itself for ever, are named", async () => {
  let isAborted = false;
  const { store, settle } = desk(
    {
      hangs: (_, signal) =>
        new Promise(() => {
          signal.addEventListener("abort", () => {
            isAborted = true;
          });
        }),
      again: ({ workspaceId }) => store.add(workspaceId, 1, "again"),
    },
    { limitMs: 20 },
  );
  store.add("a", 1, "hangs");
  await assert.rejects(settle(), {
    message:
      "The job hangs did not end within 0.02 seconds. Look for something in it that nobody ends, such as a promise.",
  });
  assert.equal(isAborted, true);
  store.rows = [];
  store.add("a", 1, "again");
  await assert.rejects(settle(), {
    message:
      "1000 jobs have run, and there are still more. The next one is again. Look whether a job enqueues itself again.",
  });
});
