// The worker without a database: who gets a place, how a try ends, and what happens at a stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseError, type TakenJob } from "@unpublished/database";
import { JobEnded } from "@unpublished/jobs";
import { MemoryJobs, working } from "./support/memory-jobs.ts";

const [acme, birch] = ["acme", "birch"];
const forever = () => new Promise<void>(() => {});
const states = (store: MemoryJobs) => store.rows.map((row) => [row.state, row.try, row.code]);

test("a job is tried until it succeeds, with one ID, and then its row is gone", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const tries: unknown[] = [];
  const { failed, pass } = await working(t, store, {
    async run(job) {
      tries.push([job.id, job.try]);
      if (job.try < 3) {
        throw new Error("The other server is down.");
      }
    },
  });
  await pass(5_000);
  assert.deepEqual(
    tries,
    [1, 2, 3].map((count) => [`${acme}-1`, count]),
  );
  assert.deepEqual(store.rows, []);
  assert.deepEqual(
    failed.map(({ error, ...entry }) => entry),
    [1, 2].map((count) => {
      const id = `${acme}-1`;
      return { name: "ticket.confirm", id, try: count, code: "job.failed", isLast: false };
    }),
  );
});

test("a job has failed after its last try, or at once if its code gives up, and never runs again", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  store.add(acme, 1, "ticket.give_up");
  const jobs = new Map([
    ["ticket.confirm", { until: { tries: 2 } }],
    ["ticket.give_up", { until: { tries: 10 } }],
  ]);
  const { failed, pass } = await working(t, store, {
    jobs,
    async run({ name }) {
      throw name === "ticket.give_up" ? new JobEnded("job.given_up", "The customer is gone.") : new Error("no");
    },
  });
  await pass(10_000);
  assert.deepEqual(states(store), [
    ["failed", 2, "job.failed"],
    ["failed", 1, "job.given_up"],
  ]);
  assert.deepEqual(
    failed.map((entry) => [entry.name, entry.try, entry.isLast]),
    [
      ["ticket.confirm", 1, false],
      ["ticket.give_up", 1, true],
      ["ticket.confirm", 2, true],
    ],
  );
});

test("(S) after 15 minutes a try is given up, and what its code still does changes nothing", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const { promise, resolve } = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  const { failed, pass } = await working(t, store, {
    run(_, signal) {
      signals.push(signal);
      return signals.length === 1 ? promise : forever();
    },
  });
  await pass(15 * 60_000 - 100);
  assert.deepEqual([signals.map(({ aborted }) => aborted), failed.length], [[false], 0]);
  await pass(2_000);
  assert.deepEqual([signals.map(({ aborted }) => aborted), failed[0]?.code], [[true, false], "job.too_slow"]);
  resolve(); // The first try ends well after all.
  await pass(1_000);
  assert.deepEqual(states(store), [["running", 2, "job.too_slow"]]);
});

for (const [places, companies, shares] of [
  [5, [acme], [5]],
  [5, [acme, birch], [1, 4]],
  [4, [acme, birch], [1, 3]],
  [1, [acme, birch], [1]],
  [0, [acme], []],
] as const) {
  test(`with ${places} places, ${companies.length} companies with 100 jobs each have ${shares.join(" and ")}`, async (t) => {
    const store = new MemoryJobs();
    for (const company of companies) {
      store.add(company, 100);
    }
    const running: TakenJob[] = [];
    const run = (job: TakenJob) => {
      running.push(job);
      return forever();
    };
    const { pass } = await working(t, store, { places, run });
    await pass(2_000);
    const counts = [...Map.groupBy(running, ({ workspaceId }) => workspaceId).values()].map(({ length }) => length);
    assert.deepEqual(counts.sort(), shares);
  });
}

test("a company that is not active is passed over for 15 seconds, and holds up no other one", async (t) => {
  const store = new MemoryJobs();
  store.inactive.add(acme);
  store.add(acme);
  store.add(birch);
  const { pass, troubles } = await working(t, store, { run: async () => {} });
  await pass(10_000);
  assert.deepEqual([store.rows.length, store.asked.filter((one) => one === acme).length, troubles], [1, 1, []]);
  store.inactive.clear();
  await pass(6_000);
  assert.deepEqual(store.rows, []);
});

test("a job that throws and one that never ends stop no other one", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 8);
  const done: string[] = [];
  const { pass } = await working(t, store, {
    run({ id }) {
      if (id === `${acme}-1`) {
        throw new Error("Not even a promise.");
      }
      done.push(id);
      return id === `${acme}-2` ? forever() : Promise.resolve();
    },
  });
  await pass(1_000);
  assert.deepEqual(
    done.sort(),
    [2, 3, 4, 5, 6, 7, 8].map((number) => `${acme}-${number}`),
  );
});

test("the database is away for some seconds: a job that ended meanwhile is saved, and others are taken again", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const { promise, resolve } = Promise.withResolvers<void>();
  const ran: string[] = [];
  const { pass, troubles, failed } = await working(t, store, {
    run({ id }) {
      ran.push(id);
      return promise;
    },
  });
  store.trouble = new Error("away");
  resolve();
  await pass(5_000);
  assert.deepEqual([store.rows.length, troubles], [1, [store.trouble]]);
  store.trouble = undefined;
  store.add(birch);
  await pass(2_000);
  assert.deepEqual([store.rows, ran, failed], [[], [`${acme}-1`, `${birch}-2`], []]);
});

test("a job that this release does not know goes back for a minute, and still has all its tries after twelve", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 1, "ticket.new");
  const jobs = new Map<string, { until: { tries: number } }>();
  const tries: number[] = [];
  const { pass, failed, unknown } = await working(t, store, {
    jobs,
    run: async (job) => {
      tries.push(job.try);
    },
  });
  await pass(12 * 60_000);
  assert.deepEqual([states(store), failed, unknown], [[["later", 0, undefined]], [], ["ticket.new"]]);
  jobs.set("ticket.new", { until: { tries: 1 } });
  await pass(62_000);
  assert.deepEqual([tries, store.rows], [[1], []]);
});

test("without a connection before its code begins, a job loses no try, but the time that it has goes on", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  store.add(acme, 1, "ticket.remind");
  const jobs = new Map([
    ["ticket.confirm", { until: { tries: 1 } }],
    ["ticket.remind", { until: { seconds: 8 } }],
  ]);
  let isBusy = true;
  const ran: string[] = [];
  const { pass, failed } = await working(t, store, {
    jobs,
    before() {
      if (isBusy) {
        throw new DatabaseError("database.busy", "");
      }
    },
    run: ({ name }) => ran.push(name),
  });
  await pass(12_000);
  assert.deepEqual(states(store), [
    ["later", 0, undefined],
    ["failed", 1, "database.busy"],
  ]);
  isBusy = false;
  await pass(6_000);
  assert.deepEqual([ran, failed.map(({ name }) => name)], [["ticket.confirm"], ["ticket.remind"]]);
});

test("after an error that nobody caught, jobs stay as they are, and whoever takes them back counts it", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 2);
  const { worker, failed } = await working(t, store, { run: forever });
  await worker.leave();
  assert.deepEqual([states(store), failed], [Array(2).fill(["running", 1, undefined]), []]);
});

test("a job of two minutes runs once, also beside another process, and stops as soon as somebody else has it", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const signals: AbortSignal[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  const { pass, beside, failed } = await working(t, store, {
    run(_, signal) {
      signals.push(signal);
      return promise;
    },
  });
  beside(async () => assert.fail("Two processes ran it."));
  await pass(120_000);
  assert.deepEqual([signals.map(({ aborted }) => aborted), states(store)], [[false], [["running", 1, undefined]]]);

  // As if this process had been silent for a minute.
  const [row = assert.fail()] = store.rows;
  row.token = "of another process";
  await pass(15_000);
  assert.equal(signals[0]?.aborted, true);
  resolve();
  await pass(1_000);
  assert.deepEqual([states(store), row.token, failed], [[["running", 1, undefined]], "of another process", []]);
});

test("jobs of a process that is gone run again, and with the third time in a row they have failed", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 2);
  const [once = assert.fail(), often = assert.fail()] = store.rows;
  Object.assign(once, { state: "running", token: "gone", try: 1 });
  Object.assign(often, { state: "running", token: "gone", try: 3, lost: 2 });
  const tries: unknown[] = [];
  const { pass, failed } = await working(t, store, { run: ({ id, try: count }) => tries.push([id, count]) });
  await pass(2_000);
  assert.deepEqual([tries, states(store)], [[[once.id, 2]], [["failed", 3, undefined]]]);
  assert.deepEqual(
    failed.map(({ id, code, isLast }) => [id, code, isLast]),
    [
      [once.id, "job.worker_lost", false],
      [often.id, "job.worker_lost", true],
    ],
  );
});

test("after a minute without a job it looks once a second, and at once if this process has just saved one", async (t) => {
  const store = new MemoryJobs();
  const ran: string[] = [];
  const { worker, pass } = await working(t, store, { run: ({ id }) => ran.push(id) });
  await pass(62_000);
  store.looks = 0;
  await pass(10_000);
  assert.ok(store.looks >= 9 && store.looks <= 11, String(store.looks));
  store.add(acme);
  worker.look();
  await pass(100);
  assert.equal(ran.length, 1);
});

test("a stop gives back at once what runs, without a lost try, and takes nothing more", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 7);
  const signals: AbortSignal[] = [];
  const { worker, pass, failed } = await working(t, store, {
    run(_, signal) {
      signals.push(signal);
      return forever();
    },
  });
  await worker.stop();
  assert.deepEqual(
    signals.map(({ aborted }) => aborted),
    Array(5).fill(true),
  );
  await pass(2_000);
  assert.deepEqual([states(store), signals.length, failed], [Array(7).fill(["waiting", 0, undefined]), 5, []]);
});
