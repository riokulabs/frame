// Jobs in the database on both servers (RFC 43). A test moves the times in the rows and does not wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../../src/connect/connect.ts";
import { type HeldJob, jobStoreOf } from "../../src/jobs/jobs.ts";
import { engines } from "../support/empty-database.ts";
import { prepareJobs } from "../support/jobs.ts";
import { proxyTo } from "../support/proxy.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const [one, two, three, four, five, six] = [1, 2, 3, 4, 5, 6].map(idOf) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const token = "019b0000-0000-7000-8000-00000000f001";
const strange = "019b0000-0000-7000-8000-00000000f002";
const start = "00000000-0000-0000-0000-000000000000";
/** Numbers, each once. */
const upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
const idsOf = (jobs: readonly { readonly id: string }[]) => jobs.map(({ id }) => id);

for (const engine of engines) {
  test(`${engine}: RFC 43 rule 25: four processes take 2,000 jobs of 20 workspaces, each once`, async (t) => {
    const { add, rows, run } = await prepareJobs(t, engine);
    const workspaceOf = (number: number) => idOf(900_000 + (number % 20));
    await add(upTo(2000).map((number) => ({ number, workspace: workspaceOf(number) })));
    const taken = await Promise.all(upTo(4).map((number) => run("takeAll", workspaceOf(number * 5))));
    assert.deepEqual(taken.flat().toSorted(), upTo(2000).map(idOf));
    assert.ok(taken.filter((ids) => ids.length > 0).length > 1, "one process had all of them, so nothing was shown");
    assert.deepEqual(await rows(), []);
  });

  test(`${engine}: RFC 43 rule 25: without the lock, the same is noticed`, async (t) => {
    const { add, run } = await prepareJobs(t, engine);
    await add(upTo(400).map((number) => ({ number })));
    const taken = (await Promise.all(upTo(4).map(() => run("takeWithoutLock", acme)))).flat();
    assert.ok(taken.length > new Set(taken).size, "no job was taken twice");
  });

  test(`${engine}: RFC 43 rule 30: a process that is gone loses its jobs, and with the third in a row they fail`, async (t) => {
    const { add, rows, run, move, store, other } = await prepareJobs(t, engine);
    await add([1, 2, 3, 4].map((number) => ({ number, at: number - 10 })));
    assert.deepEqual(await run("takeAndVanish", acme), [one, two, three, four]);
    // What it had not saved yet is as before.
    const states = async () => (await rows()).map((row) => [row.state, row.try, row.lost, row.code]);
    const free = ["waiting", 0, 0, null];
    const held = ["running", 1, 0, null];
    assert.deepEqual(await states(), [held, held, free, free]);
    assert.deepEqual(await store.takeBack(), []);
    const unsaved = await other.take(acme, 4);
    assert.deepEqual(idsOf(unsaved), [three, four]);
    for (const job of unsaved) {
      await other.done(job);
    }

    await move(-1, "state = 'running'");
    const lost = { workspaceId: acme, name: "ticket.confirm" };
    assert.deepEqual(
      (await store.takeBack()).toSorted((a, b) => (a.id < b.id ? -1 : 1)),
      [
        { ...lost, id: one, try: 1, state: "waiting" },
        { ...lost, id: two, try: 1, state: "waiting" },
      ],
    );
    assert.deepEqual(await states(), [
      ["waiting", 1, 1, null],
      ["waiting", 1, 1, null],
    ]);
    assert.deepEqual(
      (await rows()).slice(0, 2).map((row) => [row.token, row.seconds]),
      [
        [null, 0],
        [null, 0],
      ],
    );

    await move(60, `id <> '${one}'`);
    await store.take(acme, 1);
    await move(-1, "state = 'running'");
    await store.takeBack();
    assert.deepEqual((await states())[0], ["waiting", 2, 2, null]);
    await store.take(acme, 1);
    await move(-1, "state = 'running'");
    assert.deepEqual(await store.takeBack(), [{ ...lost, id: one, try: 3, state: "failed" }]);
    assert.deepEqual((await states())[0], ["failed", 3, 3, "job.worker_lost"]);
  });

  test(`${engine}: RFC 43 rules 30 and 34: a try that ends in between begins the count of lost ones again`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    await add([{ number: 1, lost: 2, try: 2 }]);
    const [job] = await store.take(acme, 1);
    assert.ok(job);
    assert.equal(await store.again(job, "data.conflict", 90_000), true);
    assert.deepEqual(await rows(), [
      {
        ...{ workspace: acme, id: one, state: "later", token: job.token },
        ...{ try: 3, lost: 0, code: "data.conflict", seconds: 90 },
      },
    ]);
  });

  test(`${engine}: a job that is put back has lost no try, and nothing of what it had before`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    await add([{ number: 1, lost: 2, try: 4 }]);
    const states = async () => (await rows()).map((row) => [row.state, row.token, row.try, row.lost, row.seconds]);
    for (const [afterMs, state, seconds] of [
      [0, "waiting", 0],
      [60_000, "later", 60],
    ] as const) {
      const [job] = await store.take(acme, 1);
      assert.ok(job);
      assert.deepEqual([job.try, await store.putBack(job, afterMs)], [5, true]);
      assert.deepEqual(await states(), [[state, null, 4, 2, seconds]]);
    }
  });

  test(`${engine}: a job that an error may have come from is due again at once, and the third time in a row it has failed`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    await add([{ number: 1, lost: 1, try: 4 }]);
    const states = async () => (await rows()).map((row) => [row.state, row.token, row.try, row.lost, row.code]);
    for (const [answer, state] of [
      ["waiting", ["waiting", null, 4, 2, null]],
      ["failed", ["failed", null, 5, 3, "job.worker_lost"]],
    ] as const) {
      const [job] = await store.take(acme, 1);
      assert.ok(job);
      assert.equal(await store.lose({ ...job, token: strange }), undefined);
      assert.equal(await store.lose(job), answer);
      assert.deepEqual(await states(), [state]);
    }
  });

  test(`${engine}: RFC 43 rules 28 and 32: who comes too late, or from another workspace, writes nothing`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    const running = { state: "running", at: 30, try: 1, lost: 1 };
    await add([
      { number: 1, token, ...running },
      { number: 2, token, ...running },
      { number: 1, token: strange, ...running, workspace: birch },
    ]);
    const before = await rows();
    const late = [
      { workspaceId: acme, id: one, token: strange },
      { workspaceId: birch, id: one, token },
      { workspaceId: birch, id: two, token },
    ];
    for (const job of late) {
      assert.equal(await store.done(job), false);
      assert.equal(await store.fail(job, "job.failed"), false);
      assert.equal(await store.again(job, "job.failed", 0), false);
      assert.equal(await store.putBack(job, 0), false);
      assert.deepEqual(await store.keep([job]), [job]);
    }
    assert.deepEqual(await rows(), before);

    // Beside one that is ours, the others are named, and only ours is kept.
    const ours = { workspaceId: acme, id: one, token };
    assert.deepEqual(await store.keep([...late, ours]), late);
    assert.deepEqual(
      (await rows()).map((row) => row.seconds),
      [60, 30, 30],
    );
    assert.deepEqual(await store.keep([]), []);
  });

  test(`${engine}: (S) whoever did not hear that a failure was written finds it, and never takes that of another for its own`, async (t) => {
    const { add, move, options, rows, store, other } = await prepareJobs(t, engine);
    const proxy = await proxyTo(t, options);
    const take = async (from: typeof store) => {
      const [job] = await from.take(acme, 1);
      assert.ok(job);
      return job;
    };
    const again = (of: typeof store, job: HeldJob) => of.again(job, "job.failed", 60_000);
    const fail = (of: typeof store, job: HeldJob) => of.fail(job, "job.failed");
    for (const [number, write] of [again, fail].entries()) {
      await add([{ number: number + 1 }]);
      const job = await take(store);
      assert.equal(await store.isFailed(job), false, "it still runs");
      const database = await openDatabase({ ...proxy.options, max: 1 });
      const cutOff = jobStoreOf(database);
      proxy.plan({ at: /COMMIT(?!T)/, does: "cut" }); // The server has saved it by then.
      await assert.rejects(write(cutOff, job));
      proxy.plan(undefined);
      assert.equal(await write(cutOff, job), false);
      assert.equal(await cutOff.isFailed(job), true);
      assert.equal(await cutOff.isFailed({ ...job, workspaceId: birch }), false);
      await database.close(AbortSignal.timeout(2000)); // PostgreSQL drops no database that somebody uses.
    }
    // Its next try is due, and then runs: that one has not failed.
    await move(-1, "state = 'later'");
    const [before] = await rows();
    await store.wakeDue();
    const first = { workspaceId: acme, id: one, token: String(before?.token) };
    assert.equal(await store.isFailed(first), true);
    const next = await take(store);
    assert.deepEqual([await store.isFailed(first), await store.isFailed(next)], [false, false]);
    await store.done(next);
    assert.equal(await store.isFailed(next), false, "it is done, and its row is gone");

    // A server without a network for a minute: another one takes the job back, and it fails there with the same code.
    await add([{ number: 3 }]);
    const ours = await take(store);
    await move(-1, "state = 'running'");
    await other.takeBack();
    assert.equal(await store.isFailed(ours), false);
    const theirs = await take(other);
    await fail(other, theirs);
    assert.equal(await fail(store, ours), false);
    assert.deepEqual([await store.isFailed(ours), await other.isFailed(theirs)], [false, true]);
  });

  test(`${engine}: RFC 43 rule 28: who says in time that a job still runs keeps it`, async (t) => {
    const { add, rows, move, store, other } = await prepareJobs(t, engine);
    await add([{ number: 1 }]);
    const [job] = await store.take(acme, 1);
    assert.ok(job);
    await move(1, "state = 'running'");
    assert.deepEqual(await store.keep([job]), []);
    assert.deepEqual(await other.takeBack(), []);
    assert.deepEqual(await other.take(acme, 4), []);
    assert.deepEqual(
      (await rows()).map((row) => [row.state, row.seconds, row.token]),
      [["running", 60, job.token]],
    );
    assert.equal(await store.done(job), true);
    assert.deepEqual([await rows(), await store.done(job)], [[], false]);
  });

  test(`${engine}: (S) a job that is just being saved holds up no other, and nobody takes it, also after its 60 seconds`, async (t) => {
    const { add, rows, pool, store, other } = await prepareJobs(t, engine);
    const running = { state: "running", at: -5, token, try: 1 };
    await add([1, 2, 3].map((number) => ({ ...running, number, ...(number === 3 && { token: strange }) })));
    const [saving, beside] = [one, two].map((id) => ({ workspaceId: acme, id, token }));
    assert.ok(saving && beside);
    const undone = new Error("undone");
    const saved = pool.use(async ({ query }) => {
      await query("BEGIN", []);
      await query(`DELETE FROM sys_job WHERE workspace_id = '${acme}' AND id = '${one}'`, []);
      const began = performance.now();
      assert.deepEqual(await store.keep([saving, beside]), []);
      assert.deepEqual(
        (await other.takeBack()).map(({ id }) => id),
        [three],
      );
      assert.ok(performance.now() - began < 2_000, "somebody waited for the row");
      await query("ROLLBACK", []);
      throw undone;
    });
    await assert.rejects(saved, (error) => error === undone);
    assert.deepEqual(
      (await rows()).map((row) => [row.state, row.lost, row.seconds]),
      [
        ["running", 0, -5],
        ["running", 0, 60],
        ["waiting", 1, 0],
      ],
    );
  });

  test(`${engine}: RFC 43 rule 29: a job waits once it is due, and not a second earlier`, async (t) => {
    const { add, rows, store, move, other } = await prepareJobs(t, engine);
    await add([
      { number: 1, state: "later", at: -5 },
      { number: 2, state: "later", at: 2 },
    ]);
    assert.equal(await store.wakeDue(), 1);
    // Since when it is due, and not since when somebody looked.
    assert.deepEqual(
      (await rows()).map((row) => [row.state, row.seconds]),
      [
        ["waiting", -5],
        ["later", 2],
      ],
    );
    await move(0, `id = '${two}'`);
    assert.equal(await other.wakeDue(), 1);
    assert.equal(await other.wakeDue(), 0);
  });

  test(`${engine}: RFC 43 rule 29: 501 at once take two steps, in all workspaces`, async (t) => {
    const { add, store } = await prepareJobs(t, engine);
    await add(upTo(501).map((number) => ({ number, state: "later", workspace: number % 2 === 0 ? acme : birch })));
    assert.deepEqual([await store.wakeDue(), await store.wakeDue(), await store.wakeDue()], [500, 1, 0]);
  });

  test(`${engine}: RFC 43 rules 25, 29 and 30: a row that somebody has locked is passed over`, async (t) => {
    const { add, pool, store } = await prepareJobs(t, engine);
    const states = ["waiting", "later", "running"];
    await add(
      states.flatMap((state, index) => [
        { number: index * 2 + 1, state },
        { number: index * 2 + 2, state },
      ]),
    );
    await pool.use(async ({ query }) => {
      await query("BEGIN", []);
      await query(
        `SELECT id FROM sys_job WHERE workspace_id = '${acme}' AND id IN ('${one}', '${three}', '${five}') FOR UPDATE`,
        [],
      );
      assert.deepEqual(idsOf(await store.take(acme, 4)), [two]);
      assert.equal(await store.wakeDue(), 1);
      assert.deepEqual(idsOf(await store.takeBack()), [six]);
      await query("ROLLBACK", []);
    });
  });

  test(`${engine}: RFC 43 rule 25: a promise that is not saved yet is taken by nobody`, async (t) => {
    const { add, ask, pool, store } = await prepareJobs(t, engine);
    await add([{ number: 1 }]);
    await pool.use(async ({ query }) => {
      await query("BEGIN", []);
      const [columns, now] = [
        "name, state, at, first_due, input, asker, request, try, lost, form",
        "'2026-12-23 10:00:00'",
      ];
      await query(
        `INSERT INTO sys_job (workspace_id, id, ${columns}) ` +
          `VALUES ('${acme}', '${two}', 'a', 'waiting', ${now}, ${now}, '{}', '{}', 'r', 0, 0, 1)`,
        [],
      );
      assert.deepEqual(idsOf(await store.take(acme, 4)), [one]);
      assert.equal(await store.nextWorkspace(start), undefined);
      await query("ROLLBACK", []);
    });
    assert.equal((await ask("SELECT id FROM sys_job")).length, 1);
  });
}
