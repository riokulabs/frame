// Jobs that wait for another release, and failed ones that go, on both servers. A test moves the times in the rows and does not wait.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tableOf } from "../../src/jobs/jobs.ts";
import { wakeParked } from "../../src/jobs/parked.ts";
import { engines } from "../support/empty-database.ts";
import { prepareJobs } from "../support/jobs.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const day = 86_400;
const parked = { state: "parked" } as const;

for (const engine of engines) {
  test(`${engine}: a parked job loses no try, and only a release that knows its name and its form wakes it, at its old place`, async (t) => {
    const { add, rows, store } = await prepareJobs(t, engine);
    await add([{ number: 1, lost: 2, try: 4 }]);
    const [job] = await store.take(acme, 1);
    assert.ok(job);
    assert.equal(await store.park({ ...job, token: idOf(77) }), false);
    assert.equal(await store.park(job), true);
    const [row] = await rows();
    assert.deepEqual([row?.state, row?.token, row?.try, row?.lost, row?.seconds], ["parked", null, 4, 2, 0]);

    await add([
      { number: 2, ...parked, at: -5_000, workspace: birch },
      { number: 3, ...parked, form: 2 },
      { number: 4, ...parked, name: "ticket.new" },
      { number: 5, state: "failed" },
    ]);
    assert.deepEqual(await store.wakeParked([]), { woken: 0, passedOver: false });
    assert.deepEqual(await store.wakeParked(["ticket.confirm", "ticket.other"]), { woken: 2, passedOver: false });
    assert.deepEqual(
      (await rows()).map(({ state, seconds }) => [state, seconds]),
      [
        ["waiting", 0],
        ["waiting", -5_000],
        ["parked", 0],
        ["parked", 0],
        ["failed", 0],
      ],
    );
  });

  const begin = engine === "postgres" ? "BEGIN" : "START TRANSACTION";
  const level = "SET TRANSACTION ISOLATION LEVEL READ COMMITTED";

  test(`${engine}: a process that looks for other parked jobs keeps none of these from being woken`, async (t) => {
    const { add, pool, store } = await prepareJobs(t, engine);
    await add([1, 2].map((number) => ({ number, ...parked })));
    await pool.use(async ({ query }) => {
      await query(engine === "postgres" ? begin : level, []);
      await query(engine === "postgres" ? level : begin, []);
      const older = tableOf(engine, query, (work) => work());
      assert.deepEqual(await wakeParked(older, ["ticket.old"]), { woken: 0, passedOver: false });
      assert.deepEqual(await store.wakeParked(["ticket.confirm"]), { woken: 2, passedOver: false });
      await query("ROLLBACK", []);
    });
  });

  test(`${engine}: (S) a job that was taken between the search and the lock stays with whoever runs it`, async (t) => {
    const { add, pool, rows, store } = await prepareJobs(t, engine);
    await add([{ number: 1, ...parked }]);
    let searches = 0;
    await pool.use(async ({ query }) => {
      const slow: typeof query = async (text, values) => {
        const answer = await query(text, values);
        searches += 1;
        if (searches === 1) {
          assert.deepEqual(await store.wakeParked(["ticket.confirm"]), { woken: 1, passedOver: false });
          assert.equal((await store.take(acme, 1)).length, 1);
        }
        return answer;
      };
      const late = tableOf(engine, slow, (work) => work());
      assert.deepEqual(await wakeParked(late, ["ticket.confirm"]), { woken: 0, passedOver: true });
    });
    const [row] = await rows();
    assert.deepEqual([row?.state, row?.try, typeof row?.token], ["running", 1, "string"]);
  });

  test(`${engine}: parked jobs that somebody has are passed over, and are woken once they are free`, async (t) => {
    const { add, pool, store, other } = await prepareJobs(t, engine);
    // One more than a call wakes. The youngest comes only once the older ones are free.
    await add(Array.from({ length: 501 }, (_, index) => ({ number: index + 1, ...parked, at: index - 600 })));
    const names = ["ticket.confirm"];
    await pool.use(async ({ query }) => {
      await query(begin, []);
      const oldest = Array.from({ length: 500 }, (_, index) => `'${idOf(index + 1)}'`).join(", ");
      await query(`SELECT id FROM sys_job WHERE workspace_id = '${acme}' AND id IN (${oldest}) FOR UPDATE`, []);
      assert.deepEqual(await store.wakeParked(names), { woken: 0, passedOver: true });
      await query("ROLLBACK", []);
    });
    // Two servers at once: each job is woken by one of them.
    let woken = 0;
    for (let calls = 0; woken < 501 && calls < 20; calls += 1) {
      const both = await Promise.all([store.wakeParked(names), other.wakeParked(names)]);
      woken += both.reduce((sum, one) => sum + one.woken, 0);
    }
    assert.equal(woken, 501);
    assert.deepEqual(await store.wakeParked(names), { woken: 0, passedOver: false });
  });

  test(`${engine}: a job has failed after a day without a release that has its name, and a newer form after 30 days`, async (t) => {
    const { add, rows, noted, store } = await prepareJobs(t, engine);
    // Ten seconds on each side, so a slow server changes nothing.
    const [before, after] = [10 - day, -10 - day];
    await noted("ticket.known", 10);
    await noted("ticket.just", day - 60);
    await noted("ticket.gone", day + 10);
    const cases = [
      [{ name: "ticket.never", at: after }, "failed"],
      [{ name: "ticket.never", at: before }, "parked"],
      [{ name: "ticket.gone", at: after }, "failed"],
      [{ name: "ticket.just", at: after }, "parked"],
      [{ name: "ticket.known", at: 100 * -day }, "parked"],
      [{ name: "ticket.known", form: 2, at: 10 - 30 * day }, "parked"],
      [{ name: "ticket.known", form: 2, at: -10 - 30 * day }, "failed"],
      [{ name: "ticket.never", at: after, state: "waiting" }, "waiting"],
      [{ name: "ticket.never", at: after, state: "later" }, "later"],
    ] as const;
    await add(cases.map(([row], index) => ({ number: index + 1, ...parked, try: 1, ...row })));
    const failed = await store.failParked();
    assert.deepEqual(
      (await rows()).map(({ state }) => state),
      cases.map(([, state]) => state),
    );
    assert.deepEqual(
      failed.map(({ id, state, try: count }) => [id, state, count]).toSorted(),
      [1, 3, 7].map((number) => [idOf(number), "failed", 1]),
    );
    const [first] = await rows();
    assert.deepEqual([first?.code, first?.seconds], ["job.handler_missing", 0]);
    assert.deepEqual(await store.failParked(), []);
  });

  test(`${engine}: each process says which names it knows, also two at once, and the last time counts`, async (t) => {
    const { add, ask, noted, store, other } = await prepareJobs(t, engine);
    await noted("ticket.confirm", 3 * day);
    await store.noteNames([]);
    await Promise.all([
      store.noteNames(["ticket.new", "ticket.confirm"]),
      other.noteNames(["ticket.confirm", "ticket.new"]),
    ]);
    const names = (await ask("SELECT name FROM sys_job_name ORDER BY name")).map(({ name }) => name);
    assert.deepEqual(names, ["ticket.confirm", "ticket.new"]);
    await add(names.map((name, index) => ({ number: index + 1, ...parked, name: String(name), at: -2 * day })));
    assert.deepEqual(await store.failParked(), []);
  });

  test(`${engine}: a failed job goes 30 days after it failed, 1,000 at a time and in every company, and a locked one later`, async (t) => {
    const { add, ask, pool, rows, store } = await prepareJobs(t, engine);
    const failed = { state: "failed", at: -10 - 30 * day } as const;
    const others = ["waiting", "later", "running", "parked"].map((state) => ({ ...failed, state }));
    await add([{ ...failed, at: 10 - 30 * day }, ...others].map((row, index) => ({ number: index + 1, ...row })));
    const left = await rows();
    await add(
      Array.from({ length: 1_001 }, (_, index) => ({
        ...{ number: index + 100, ...failed },
        workspace: index % 2 === 0 ? acme : birch,
      })),
    );
    await pool.use(async ({ query }) => {
      await query(engine === "postgres" ? "BEGIN" : "START TRANSACTION", []);
      await query(`SELECT id FROM sys_job WHERE workspace_id = '${acme}' AND id = '${idOf(100)}' FOR UPDATE`, []);
      assert.deepEqual([await store.removeFailed(), await store.removeFailed()], [1_000, 0]);
      await query("ROLLBACK", []);
    });
    assert.equal(await store.removeFailed(), 1);
    assert.deepEqual(await rows(), left);
    assert.deepEqual(
      (await ask("SELECT COUNT(*) AS count FROM sys_job")).map(({ count }) => Number(count)),
      [5],
    );
  });

  test(`${engine}: the count of a request goes 30 days after it was raised last, in every company`, async (t) => {
    const { ask, counted, store } = await prepareJobs(t, engine);
    await counted(acme, "old", 30 * day + 10);
    await counted(birch, "old", 30 * day + 10);
    await counted(birch, "young", 30 * day - 10);
    assert.deepEqual([await store.removeCounts(), await store.removeCounts()], [2, 0]);
    const left = await ask("SELECT request FROM sys_job_count");
    assert.deepEqual(
      left.map(({ request }) => request),
      ["young"],
    );
  });
}
