// What one turn of a process gives (RFC 43 rules 24, 25 and 31), and which index each statement uses.
import assert from "node:assert/strict";
import { test } from "node:test";
import { takeBack, wakeDue } from "../../src/jobs/due.ts";
import { endTry, isFailedTry, keepJobs } from "../../src/jobs/end.ts";
import { removeCounts, removeFailed } from "../../src/jobs/old.ts";
import { failParked, wakeParked } from "../../src/jobs/parked.ts";
import { tableOf } from "../../src/jobs/send.ts";
import { nextWorkspace, takeJobs } from "../../src/jobs/take.ts";
import { engines } from "../support/empty-database.ts";
import { prepareJobs } from "../support/jobs.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const start = "00000000-0000-0000-0000-000000000000";
const last = "ffffffff-ffff-7fff-8fff-ffffffffffff";
const token = "019b0000-0000-7000-8000-00000000f001";
const numbers = (jobs: readonly { readonly id: string }[]) => jobs.map(({ id }) => Number(id.slice(-6)));

for (const engine of engines) {
  test(`${engine}: RFC 43 rule 25: a turn has the jobs of one workspace that are due longest, and 4 at most`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    await add([
      ...[5, 3, 6, 1, 2, 4].map((number, index) => ({ number, at: index - 20 })),
      { number: 7, at: -90, workspace: birch },
      { number: 8, at: -90, state: "later" },
    ]);
    const [job, ...others] = await store.take(acme, 1);
    assert.ok(job);
    const { token: given, sinceDueMs, ...rest } = job;
    assert.deepEqual(
      [rest, others],
      [
        {
          ...{
            workspaceId: acme,
            id: idOf(5),
            name: "ticket.confirm",
            input: { ticket: 5 },
            asker: { kind: "member" },
          },
          ...{ request: "request-1", try: 1 },
        },
        [],
      ],
    );
    assert.ok(sinceDueMs >= 20_000 && sinceDueMs < 40_000, String(sinceDueMs));
    const next = await store.take(acme, 9);
    assert.deepEqual(numbers(next), [3, 6, 1, 2]);
    assert.ok(next.every((one) => one.token !== given));
    assert.deepEqual(
      (await rows()).filter((row) => row.id === idOf(5)).map((row) => [row.state, row.token, row.try, row.seconds]),
      [["running", given, 1, 60]],
    );
    assert.deepEqual(numbers(await store.take(acme, 4)), [4]);
    for (const wrong of [0, -1, 1.5, Number.NaN]) {
      await assert.rejects(store.take(birch, wrong), TypeError);
    }
    await assert.rejects(store.take("birch", 1), { code: "workspace.missing" });
  });

  test(`${engine}: RFC 43 rule 24: the next workspace with a waiting job, and behind the last one the first again`, async (t) => {
    const { add, store } = await prepareJobs(t, engine);
    assert.equal(await store.nextWorkspace(start), undefined);
    await add([
      { number: 1, workspace: birch },
      { number: 2, workspace: acme },
      { number: 3, workspace: acme },
      { number: 4, workspace: idOf(1), state: "later" },
    ]);
    const steps = [start, acme, birch, last];
    assert.deepEqual(await Promise.all(steps.map((after) => store.nextWorkspace(after))), [acme, birch, acme, acme]);
    await store.take(birch, 4);
    assert.equal(await store.nextWorkspace(acme), acme);
  });

  test(`${engine}: RFC 43: a job of a newer release is parked, and that is no try`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    await add([
      { number: 1, form: 2, at: -9 },
      { number: 2, at: -5 },
    ]);
    assert.deepEqual(numbers(await store.take(acme, 4)), [2]);
    assert.deepEqual(
      (await rows()).map((row) => [row.state, row.try, row.seconds, row.token === null]),
      [
        ["parked", 0, 0, true],
        ["running", 1, 60, false],
      ],
    );
  });

  test(`${engine}: RFC 43 rule 23: no function touches a job that is over or parked`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    // With a token, which none of them has: so it is the state that keeps them.
    await add(["failed", "parked"].map((state, index) => ({ number: index + 1, state, token, at: -500 })));
    const before = await rows();
    assert.equal(await store.nextWorkspace(start), undefined);
    assert.deepEqual([await store.take(acme, 4), await store.wakeDue(), await store.takeBack()], [[], 0, []]);
    for (const id of [1, 2].map(idOf)) {
      const job = { workspaceId: acme, id, token };
      assert.deepEqual(await store.keep([job]), [job]);
      const ends = [
        await store.done(job),
        await store.fail(job, "job.failed"),
        await store.again(job, "job.failed", 0),
      ];
      assert.deepEqual(ends, [false, false, false]);
    }
    assert.deepEqual(
      (await rows()).map(({ seconds, ...row }) => row),
      before.map(({ seconds, ...row }) => row),
    );
  });

  test(`${engine}: RFC 43: each statement uses the index that it names`, { skip: engine !== "mariadb" }, async (t) => {
    const { ask, add, pool } = await prepareJobs(t, engine);
    await add(
      ["waiting", "later", "running", "waiting", "failed"].flatMap((state, kind) =>
        Array.from({ length: 200 }, (_, index) => {
          const number = index * 5 + kind;
          return { number, state, token, at: -5, workspace: idOf(900_000 + (number % 50)), lost: number % 3 };
        }),
      ),
    );
    await add(Array.from({ length: 200 }, (_, index) => ({ number: 2_000 + index, state: "parked", at: -5 })));
    await ask("ANALYZE TABLE sys_job");
    const used: string[][] = [];
    const job = { workspaceId: idOf(900_002), id: idOf(2), token };
    await pool.use(async ({ query }) => {
      const explained: typeof query = async (text, values) => {
        const [plan] = (await query(`EXPLAIN ${text}`, values)).rows;
        // `ALL` and `index` read the whole table.
        const isWhole = ["ALL", "index"].includes(String(plan?.type));
        used.push([text.replace(/^(\w+).*state = '(\w+)'.*$/s, "$1 $2"), String(plan?.key), isWhole ? "all" : "some"]);
        return query(text, values);
      };
      const table = tableOf(engine, explained, (work) => work());
      await nextWorkspace(table, acme);
      await takeJobs(table, idOf(900_000), 4);
      await wakeDue(table);
      // Before the others are taken back: this one is over its time as well, and would be gone.
      await keepJobs(table, [job, { ...job, token: acme }]);
      await takeBack(table);
      await endTry(table, job, { state: "done" });
      await wakeParked(table, ["ticket.confirm"]);
      await failParked(table);
      await removeFailed(table);
      await isFailedTry(table, { workspaceId: idOf(900_004), id: idOf(4), token });
      await removeCounts(table);
    });
    const names = (kind: string) =>
      used.filter(([text]) => text?.startsWith(kind)).map(([, key, all]) => `${key} ${all}`);
    const [byWorkspace, byTime] = ["sys_ix_sys_job_a83f449941 some", "sys_ix_sys_job_10bc115a05 some"];
    // Those by the primary key are of the sign of life: whose row is free, and then which are still there.
    assert.deepEqual(names("SELECT"), [
      byWorkspace,
      byWorkspace,
      byTime,
      "PRIMARY some",
      "PRIMARY some",
      byTime,
      // Parked ones are found by their time, and locked by their ID.
      ...[byTime, "PRIMARY some", byTime, byTime],
      "PRIMARY some",
      "sys_ix_sys_job_count_c105104b3a some",
    ]);
    assert.deepEqual(names("UPDATE"), Array(6).fill("PRIMARY some"));
    assert.deepEqual(names("DELETE"), ["PRIMARY some"]);
  });
}
