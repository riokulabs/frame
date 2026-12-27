// Which release decides about work at fixed times, and the rows of each company (RFC 43 rules 85 to 87), on both servers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { poolOf } from "../../src/connect/connect.ts";
import { tableOf } from "../../src/jobs/jobs.ts";
import { decide, fillRows } from "../../src/schedules/plans.ts";
import { inTransaction } from "../../src/transaction/transaction.ts";
import { engines } from "../support/empty-database.ts";
import { planOf, prepareSchedules, times } from "../support/schedules.ts";
import { acme, idOf } from "../support/tables.ts";

const [a, b, c] = [idOf(701), idOf(702), idOf(703)];
const start = "00000000-0000-0000-0000-000000000000";
const says = { "invoice.find": "day at 08:00" };
const [one, two, three] = [planOf("p1", says), planOf("p2", says), planOf("p3", says)];

for (const engine of engines) {
  test(`${engine}: a new plan begins with the next time, the same words keep theirs, and other words give no date a second run`, async (t) => {
    const world = await prepareSchedules(t, engine, [acme]);
    let clock = new Date("2026-03-02T09:00:00Z");
    const store = await world.open(() => clock);
    let number = 0;
    const release = async (schedules: Readonly<Record<string, string>>, text?: string) => {
      clock = text === undefined ? new Date(clock.getTime() + 1) : new Date(`2026-${text.replace(" ", "T")}:00Z`);
      number += 1;
      const plan = planOf(`p${number}`, schedules);
      assert.equal(await store.decide(plan, 0), "not done");
      await store.fill(plan, times);
      return { plan, rows: await world.rows() };
    };
    const make = async (plan: typeof one, text: string) => {
      clock = new Date(`2026-${text.replace(" ", "T")}:00Z`);
      await store.makeRuns({ plan, times, roles: new Map([["invoice.find", "robot"]]) });
      return world.rows();
    };
    assert.deepEqual((await release(says)).rows, ["invoice.find | 03-03 08:00 | no run | 0"]);
    // Three days without any server, and then a new release with the same words: one run for what has passed.
    const same = await release(says, "03-05 09:00");
    assert.deepEqual(same.rows, ["invoice.find | 03-03 08:00 | no run | 0"]);
    const ran = "03-03 08:00 to 03-05 08:00 | 0";
    assert.deepEqual(await make(same.plan, "03-05 09:01"), [`invoice.find | 03-06 08:00 | ${ran}`]);
    // Today it ran already. A later hour begins tomorrow.
    assert.deepEqual((await release({ "invoice.find": "day at 18:00" })).rows, [`invoice.find | 03-06 18:00 | ${ran}`]);
    // It is 09:01, and that is 5 March in both zones. In one that is 16 hours ahead, 6 March has begun, and at 08:00 there it ran for the 5th here.
    const zone = await release({ "invoice.find": "day at 03:00 +16" }, "03-05 10:00");
    assert.deepEqual(zone.rows, [`invoice.find | 03-06 11:00 | ${ran}`]);
    // Gone for an hour. It still knows that today had its run, by the words before.
    await release({});
    assert.deepEqual((await release({ "invoice.find": "day at 18:00" })).rows, [`invoice.find | 03-06 18:00 | ${ran}`]);
    await release({});
    assert.deepEqual((await release({ "invoice.find": "day at 18:00" })).rows, [`invoice.find | 03-06 18:00 | ${ran}`]);
    // An interval knows no date.
    assert.deepEqual((await release({ "invoice.find": "15 minutes" }, "03-05 10:01")).rows, [
      `invoice.find | 03-05 10:15 | ${ran}`,
    ]);
    assert.deepEqual((await release({ "invoice.find": "10 minutes" })).rows, [`invoice.find | 03-05 10:10 | ${ran}`]);
    // Gone for a day and back: nothing is made up for, and 31 days later the row is still there.
    assert.deepEqual((await release({})).rows, [`invoice.find | gone | ${ran}`]);
    const back = await release(says, "03-07 12:00");
    assert.deepEqual(back.rows, [`invoice.find | 03-08 08:00 | ${ran}`]);
    clock = new Date("2026-04-08T07:00:00Z");
    assert.equal(await store.removeOld(), 0);
    await release({}, "04-08 07:00");
    clock = new Date("2026-05-08T06:00:00Z");
    assert.equal(await store.removeOld(), 0);
    clock = new Date("2026-05-08T07:01:00Z");
    assert.equal(await store.removeOld(), 1);
  });

  test(`${engine}: (S) once another plan decides, a server of the old one writes nothing more, and until then the new one waits`, async (t) => {
    const { open, runs, ask, ago, q, jobs } = await prepareSchedules(t, engine, [acme]);
    const [old, next] = [await open(), await open()];
    await runs(old.database, a, one.id);
    await old.decide(one, 0);
    await old.fill(one, times);
    await runs(next.database, b, two.id);
    await pause(5);
    let hasTaken = false;
    const taking = Promise.withResolvers<void>();
    const { database } = old;
    await inTransaction(engine, poolOf(database), "transaction", async (query, work) => {
      await fillRows(tableOf(engine, query, work), one, times, start);
      next
        .decide(two, 0)
        .then(() => {
          hasTaken = true;
        })
        .then(taking.resolve, taking.reject);
      await pause(300);
      assert.equal(hasTaken, false, "It did not wait for the transaction of the old one.");
    });
    await taking.promise;
    await ask(`UPDATE sys_schedule SET ${q("next")} = ${ago(1)}`);
    const roles = new Map([["invoice.find", "robot"]]);
    assert.deepEqual(await old.makeRuns({ plan: one, times, roles }), { made: 0, isMore: false });
    await ask("DELETE FROM sys_schedule");
    await old.fill(one, times);
    assert.deepEqual([await ask("SELECT name FROM sys_schedule"), await jobs()], [[], []]);
    assert.equal(await next.decide(two, 0), "not done");
  });

  test(`${engine}: (S) who decides is worked out behind the lock, so of two that take over at once the newer one stays`, async (t) => {
    const { open, runs } = await prepareSchedules(t, engine, [acme]);
    const [store, other] = [await open(), await open()];
    const { database } = store;
    await runs(database, a, one.id);
    await store.decide(one, 0);
    await pause(5);
    await store.decide(two, 0);
    assert.equal(await store.decide(one, 0), "not done", "Nobody of the second one is left.");
    await runs(database, b, two.id);
    await runs(database, c, three.id);
    await pause(5);
    // The third has taken over, and that is not saved yet. The second still sees the first one.
    const { answer } = await inTransaction(engine, poolOf(database), "transaction", async (query, work) => {
      assert.equal(await decide(tableOf(engine, query, work), three, 0), "not done");
      const second = other.decide(two, 0);
      await pause(200);
      return { answer: second };
    });
    assert.equal(await answer, "another");
  });

  test(`${engine}: a process that dies while 2,500 companies get their rows is followed by one that gives them to the rest`, async (t) => {
    const companies = Array.from({ length: 2_500 }, (_, index) => idOf(index + 1));
    const { open, ask } = await prepareSchedules(t, engine, companies);
    const store = await open();
    const count = async () => Number((await ask("SELECT count(*) AS n FROM sys_schedule"))[0]?.["n"]);
    await store.decide(one, 0);
    const { database } = store;
    await inTransaction(engine, poolOf(database), "transaction", (query, work) =>
      fillRows(tableOf(engine, query, work), one, times, start),
    );
    assert.deepEqual([await count(), await store.decide(one, 0)], [1_000, "not done"]);
    const other = await open();
    await Promise.all([other.fill(one, times), store.fill(one, times)]);
    assert.deepEqual([await count(), await store.decide(one, 0)], [2_500, "done"]);
  });
}
