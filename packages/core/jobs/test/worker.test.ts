// The worker without a database: who gets a place, how a try ends, and what happens at a stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { JobLost } from "@unpublished/actions";
import { DatabaseError, type TakenJob } from "@unpublished/database";
import { JobEnded, NotYetPossible } from "@unpublished/jobs";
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

test("each try tells once how it ended, how long it ran and for which request, and what was no try tells nothing", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  store.add(acme, 1, "ticket.give_up");
  const ended: unknown[] = [];
  const tokens = new Set<string>();
  let isAway = true;
  const { pass } = await working(t, store, {
    jobs: new Map(["ticket.confirm", "ticket.give_up"].map((name) => [name, { until: { tries: 3 } }])),
    onEndedTry({ token, ...one }) {
      tokens.add(`${one.id} ${token}`);
      ended.push(one);
    },
    before() {
      if (isAway) {
        throw new DatabaseError("database.unavailable", "It is away.");
      }
    },
    async run({ name, try: count }) {
      if (name === "ticket.give_up") {
        throw new JobEnded("job.given_up", "The customer is gone.");
      }
      await new Promise((done) => setTimeout(done, 300));
      if (count < 3) {
        throw new Error("The other server is down.");
      }
    },
  });
  await pass(2_000);
  assert.deepEqual(ended, []);
  isAway = false;
  await pass(20_000);
  const of = (id: string, name: string, milliseconds: number, results: readonly string[]) =>
    results.map((result) => ({ id, name, request: "r", result, milliseconds }));
  assert.deepEqual(ended, [
    ...of("acme-2", "ticket.give_up", 0, ["failed"]),
    ...of("acme-1", "ticket.confirm", 300, ["again", "again", "done"]),
  ]);
  assert.equal(tokens.size, 4, "each run can be told apart");
});

test("(S) after 15 minutes a try is given up, and what its code still does changes nothing", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const { promise, resolve } = Promise.withResolvers<() => never>();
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
  resolve(() => assert.fail("What it started is saved.")); // The first try ends well after all.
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

test("a job with an unknown name waits for a release that has it, takes no place, and is no try", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 100, "ticket.new");
  store.add(acme);
  const ran: string[] = [];
  const { pass, failed, unknown } = await working(t, store, { places: 1, run: ({ name }) => ran.push(name) });
  await pass(60_000);
  assert.deepEqual([states(store), failed], [Array(100).fill(["parked", 0, undefined]), []]);
  assert.deepEqual([ran, unknown], [["ticket.confirm"], ["ticket.new"]]);
});

test("a release wakes all jobs that it knows at once, also if the whole app was off for two days", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 1_001); // More than two steps.
  store.add(acme, 1, "ticket.old");
  for (const row of store.rows) {
    row.state = "parked";
  }
  store.now = 2 * 86_400_000;
  store.trouble = new DatabaseError("database.unavailable", ""); // It is not there yet when the worker starts.
  const ran: string[] = [];
  const { pass, failed } = await working(t, store, { places: 100, run: ({ id }) => ran.push(id) });
  store.trouble = undefined;
  await pass(12_000);
  assert.equal(new Set(ran).size, 1_001);
  assert.deepEqual(
    failed.map(({ name, code, isLast }) => [name, code, isLast]),
    [["ticket.old", "job.handler_missing", true]],
  );
  assert.deepEqual(
    [states(store), [...store.names.keys()]],
    [[["failed", 0, "job.handler_missing"]], ["ticket.confirm"]],
  );
});

test("without a connection before its code begins, a job loses no try, and its time ends it only once its code has begun", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  store.add(acme, 2, "ticket.remind");
  const [, begunOnce] = store.rows;
  Object.assign(begunOnce ?? {}, { try: 1 });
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
    run({ name }) {
      ran.push(name);
      if (name === "ticket.remind") {
        throw new Error("It has no time left for another try.");
      }
    },
  });
  await pass(12_000);
  assert.deepEqual(states(store), [
    ["later", 0, undefined],
    ["failed", 2, "database.busy"],
    ["later", 0, undefined],
  ]);
  isBusy = false;
  await pass(6_000);
  assert.deepEqual(ran.toSorted(), ["ticket.confirm", "ticket.remind"]);
  assert.deepEqual(
    failed.map(({ code, isLast }) => [code, isLast]),
    [
      ["database.busy", true],
      ["job.failed", true],
    ],
  );
});

test("failed jobs and old counts go after 30 days, all in one round, and nothing else does", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 2_001, "ticket.old");
  store.add(birch, 2, "ticket.old");
  for (const row of store.rows) {
    row.state = "failed";
  }
  const [parked, failed] = store.rows.slice(-2);
  Object.assign(parked ?? {}, { state: "parked", at: 30 * 86_400_000 });
  Object.assign(failed ?? {}, { at: 50_000 });
  store.now = 30 * 86_400_000;
  store.oldCounts = [1_000, 1_000, 3];
  const { pass } = await working(t, store, { run: () => {} });
  await pass(100);
  assert.deepEqual(store.rows, [parked, failed]);
  assert.deepEqual(store.oldCounts, []);
  await pass(60_000);
  assert.deepEqual(store.rows, [parked]);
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

test("a woken job is looked for each second until five rounds found none, and jobs of others change nothing", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 600, "ticket.new");
  store.add(acme);
  for (const row of store.rows) {
    row.state = "parked";
  }
  const [ours] = store.rows.splice(-1);
  const rounds: number[] = [];
  const wake = store.wakeParked.bind(store);
  store.wakeParked = async (names) => {
    rounds.push(store.now / 1_000);
    const found = await wake(names);
    // Somebody has the job just then.
    return rounds.length === 2 ? { woken: 0, passedOver: true } : found;
  };
  const { worker, pass } = await working(t, store, { run: () => {} });
  await pass(16_500);
  store.rows.push(ours ?? assert.fail());
  store.trouble = new DatabaseError("database.unavailable", "");
  await pass(1_000);
  store.trouble = undefined;
  await pass(24_000);
  // The error at 17 is no round that found none. At 18 the job was there, and after five more it is quiet.
  assert.deepEqual(rounds, [0, 15, 16, 17, 18, 19, 20, 21, 22, 23, 38]);
  store.add(acme);
  Object.assign(store.rows.at(-1) ?? {}, { state: "parked" });
  await pass(13_000);
  assert.equal(rounds.at(-1), 54); // One second after the job was found.
  await worker.stop(); // Although nobody moves the clock.
});

test("a job that an older server took first and parked again, twice, runs here within seconds, and once", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const [row = assert.fail()] = store.rows;
  row.state = "parked";
  // How long the older server has it. The second time, a round here finds nothing parked.
  const held = [100, 1_500];
  const wake = store.wakeParked.bind(store);
  store.wakeParked = async (names) => {
    const found = await wake(names);
    const ms = found.woken > 0 ? held.shift() : undefined;
    if (ms !== undefined) {
      Object.assign(row, { state: "running", token: "older", try: 1, at: store.now + 60_000 });
      setTimeout(() => void store.park({ workspaceId: acme, id: row.id, token: "older" }), ms);
    }
    return found;
  };
  const ran: number[] = [];
  const { pass } = await working(t, store, { run: () => ran.push(store.now) });
  await pass(20_000);
  assert.deepEqual([ran.length, held.length, store.rows], [1, 0, []]);
  assert.ok(Number(ran[0]) <= 3_500, String(ran[0]));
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

/** Ends after so many seconds, or never. */
const lasting = (seconds: number | undefined, end?: () => void) =>
  new Promise<void>((resolve) => {
    if (seconds !== undefined) {
      setTimeout(() => {
        end?.();
        resolve();
      }, seconds * 1_000);
    }
  });

test("a stop lets jobs run for 30 seconds more and takes no new one, and what still runs then loses no try", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 3);
  store.add(acme, 1, "ticket.remind");
  const [short, long, bad, other] = store.rows.map(({ id }) => id);
  const signals = new Map<string, AbortSignal>();
  const known = { until: { tries: 10 } };
  const { worker, pass, failed, brokenOff } = await working(t, store, {
    jobs: new Map([
      ["ticket.confirm", known],
      ["ticket.remind", known],
    ]),
    async run({ id }, signal) {
      signals.set(id, signal);
      await lasting(id === short ? 10 : id === bad ? 5 : undefined);
      if (id === bad) {
        throw new Error("The other side is down.");
      }
    },
  });
  let isOver = false;
  const over = worker.stop().then(() => {
    isOver = true;
  });
  store.add(acme, 1);
  const added = store.rows.at(-1)?.id;
  const stateOf = (id: string | undefined) => {
    const row = store.rows.find((one) => one.id === id);
    return row && [row.state, row.try, row.lost];
  };
  await pass(29_000);
  assert.deepEqual([stateOf(short), stateOf(long), stateOf(added)], [undefined, ["running", 1, 0], ["waiting", 0, 0]]);
  assert.deepEqual([stateOf(bad)?.[1], failed.map(({ id, code }) => [id, code])], [1, [[bad, "job.failed"]]]);
  assert.deepEqual([signals.get(String(long))?.aborted, isOver, brokenOff], [false, false, []]);

  await pass(1_100);
  await over;
  assert.equal(signals.get(String(long))?.aborted, true);
  assert.deepEqual([stateOf(long), stateOf(other), stateOf(added)], Array(3).fill(["waiting", 0, 0]));
  assert.deepEqual(brokenOff, [
    ["ticket.confirm", 1],
    ["ticket.remind", 1],
  ]);
  assert.equal(signals.size, 4, "the new one never ran");
});

test("a second stop breaks off at once, and a stop without a job is over at once", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 2);
  const { worker, brokenOff } = await working(t, store, { run: () => lasting(undefined) });
  const first = worker.stop();
  await worker.stop("now");
  await first;
  assert.deepEqual([states(store), brokenOff], [Array(2).fill(["waiting", 0, undefined]), [["ticket.confirm", 2]]]);
  await worker.stop();
});

test("a job that ends during a stop while the database is away for a moment is written as done all the same", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const { worker, pass } = await working(t, store, {
    run: () =>
      lasting(10, () => {
        store.trouble = new DatabaseError("database.unavailable", "");
      }),
  });
  const over = worker.stop();
  await pass(11_500);
  store.trouble = undefined;
  await pass(1_500);
  await over;
  assert.deepEqual(store.rows, []);
});

test("after an error that nobody caught, jobs have 3 seconds, and each that still runs is counted as lost", async (t) => {
  for (const isHurried of [false, true]) {
    const store = new MemoryJobs();
    store.add(acme, 3);
    const [short, once, often] = store.rows;
    assert.ok(short && once && often);
    Object.assign(often, { lost: 2, try: 4 });
    const { worker, pass, failed } = await working(t, store, {
      run: ({ id }) => lasting(id === short.id ? 2 : undefined),
    });
    const over = worker.stop("failed");
    await pass(2_900);
    assert.deepEqual([store.rows.length, once.state], [2, "running"]);
    if (isHurried) {
      await worker.stop("now"); // The error came first, so it is counted all the same.
    } else {
      await pass(200);
    }
    await over;
    assert.deepEqual([once.state, once.try, once.lost], ["waiting", 0, 1]);
    assert.deepEqual([often.state, often.try, often.lost], ["failed", 5, 3]);
    assert.deepEqual(
      failed.map(({ id, code, isLast }) => [id, code, isLast]),
      [
        [once.id, "job.worker_lost", false],
        [often.id, "job.worker_lost", true],
      ],
    );
    t.mock.timers.reset();
  }
});

test("(S) of a job that went to another process while it began to save, nothing is written and nothing is said", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const { failed, troubles, pass } = await working(t, store, {
    async run() {
      Object.assign(store.rows[0] ?? {}, { token: "of another process" });
      throw new JobLost();
    },
  });
  await pass(1_000);
  assert.deepEqual([states(store), failed, troubles], [[["running", 1, undefined]], [], []]);
});

test("a try is reported once its end is written, and not at all if the row is gone: then the change of the job was saved", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 2);
  const jobs = new Map([["ticket.confirm", { until: { tries: 1 } }]]);
  const ended: unknown[] = [];
  const { failed, pass } = await working(t, store, {
    jobs,
    onEndedTry: ({ result }) => ended.push(result),
    async run({ id }) {
      if (id.endsWith("-1")) {
        store.rows = store.rows.filter((row) => row.id !== id);
      }
      throw new Error("Nobody heard the answer.");
    },
  });
  await pass(1_000);
  assert.deepEqual(
    failed.map(({ id, isLast }) => [id, isLast]),
    [[`${acme}-2`, true]],
  );
  assert.deepEqual(ended, ["failed"], "the window hears of the same one alone");
  assert.deepEqual(states(store), [["failed", 1, "job.failed"]]);
});

test("(S) what a job started is saved with its end, asked again without its code while nobody answers, and kept meanwhile", async (t) => {
  const store = new MemoryJobs();
  store.add(acme);
  const [ran, ended]: [number[], string[]] = [[], []];
  let answers = ["database.unavailable", "database.outcome_unknown", "database.conflict", "slow"];
  const { failed, pass } = await working(t, store, {
    onEndedTry: ({ result }) => ended.push(result),
    run(job) {
      ran.push(job.try);
      return async () => {
        const [next = "", ...others] = answers;
        answers = others;
        if (next.startsWith("database.")) {
          throw new DatabaseError(next as "database.conflict", "Nobody knows.");
        }
        // Longer than a job is ours without a sign of life.
        await new Promise((done) => setTimeout(done, 90_000));
        return store.done(job);
      };
    },
  });
  await pass(60_000);
  assert.deepEqual([states(store), ended], [[["running", 1, undefined]], []]);
  await pass(40_000);
  assert.deepEqual([ran, store.rows, failed, ended], [[1], [], [], ["done"]]);
});

test("(S) an end that cannot be saved is a try that failed, and one of a job that is over says nothing", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 1, "ticket.hidden");
  store.add(acme, 1, "ticket.many");
  store.add(acme, 1, "ticket.over");
  const until = { tries: 2 };
  const ended: unknown[] = [];
  const { failed, pass } = await working(t, store, {
    jobs: new Map(["ticket.hidden", "ticket.many", "ticket.over"].map((name) => [name, { until }])),
    onEndedTry: ({ name, result }) => ended.push([name, result]),
    run: (job) => async () => {
      if (job.name === "ticket.over") {
        await store.done(job);
        return false;
      }
      throw job.name === "ticket.many"
        ? new JobEnded("job.too_many", "Too many.")
        : new NotYetPossible("data.not_found", "It has gone.");
    },
  });
  await pass(10_000);
  assert.deepEqual(states(store), [
    ["failed", 2, "data.not_found"],
    ["failed", 1, "job.too_many"],
  ]);
  assert.deepEqual(
    failed.map((entry) => [entry.name, entry.isLast]),
    [
      ["ticket.hidden", false],
      ["ticket.many", true],
      ["ticket.hidden", true],
    ],
  );
  assert.deepEqual(ended.length, 3);
});

test("a failure whose answer got lost is reported once, and nobody asks after one that was heard", async (t) => {
  const store = new MemoryJobs();
  const { failed, pass } = await working(t, store, {
    jobs: new Map([["ticket.confirm", { until: { tries: 2 } }]]),
    random: () => 0.9, // Without a pause, the next try would begin before anybody can ask after this one.
    run() {
      throw new Error("It fails.");
    },
  });
  const reported = () => failed.splice(0).map(({ try: count, isLast }) => [count, isLast]);
  store.add(acme);
  await pass(10_000);
  assert.deepEqual(
    [reported(), store.doubts],
    [
      [
        [1, false],
        [2, true],
      ],
      0,
    ],
  );

  // The answer to the write is lost, and then also that to the question.
  store.add(acme);
  store.unheard.add("again").add("isFailed");
  await pass(20_000);
  assert.deepEqual(reported(), [
    [1, false],
    [2, true],
  ]);
  assert.equal(store.doubts, 2);

  // The write never arrives, and another process has the job by then.
  store.add(acme);
  store.trouble = undefined;
  const { again } = store;
  store.again = async (job) => {
    store.again = again;
    const row = store.rows.find(({ id }) => id === job.id);
    Object.assign(row ?? {}, { token: "of another process" });
    throw new Error("The connection was cut.");
  };
  await pass(5_000);
  assert.deepEqual(reported(), []);
});

test("(S) an end whose answer got lost, and that is refused when it is asked again, is reported once, or not at all if it was saved", async (t) => {
  const store = new MemoryJobs();
  store.add(acme, 1, "ticket.saved");
  store.add(acme, 1, "ticket.lost");
  const asked = new Set<string>();
  const { failed, pass } = await working(t, store, {
    jobs: new Map(["ticket.saved", "ticket.lost"].map((name) => [name, { until: { tries: 3 } }])),
    run: (job) => async () => {
      if (asked.has(job.name)) {
        throw new JobEnded("job.too_many", "Too many.");
      }
      asked.add(job.name);
      if (job.name === "ticket.saved") {
        await store.done(job);
      }
      throw new DatabaseError("database.outcome_unknown", "Nobody knows.");
    },
  });
  await pass(10_000);
  assert.deepEqual(
    failed.map(({ name, code, isLast }) => [name, code, isLast]),
    [["ticket.lost", "job.too_many", true]],
  );
  assert.deepEqual(states(store), [["failed", 1, "job.too_many"]]);
});
