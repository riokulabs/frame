// Which release decides about work at fixed times, and the rows of each company (RFC 43 rules 85 to 87), on both servers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { poolOf } from "../../src/connect/connect.ts";
import { tableOf } from "../../src/jobs/jobs.ts";
import { withdraw } from "../../src/run/fits.ts";
import { decide, fillRows } from "../../src/schedules/plans.ts";
import { inTransaction } from "../../src/transaction/transaction.ts";
import { addLocalRow } from "../../src/workspaces/workspaces.ts";
import { engines } from "../support/empty-database.ts";
import { planOf, prepareSchedules, times } from "../support/schedules.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const [a, b, c] = [idOf(701), idOf(702), idOf(703)];
const start = "00000000-0000-0000-0000-000000000000";
const says = { "invoice.find": "day at 08:00" };
const [one, two, three] = [planOf("p1", says), planOf("p2", says), planOf("p3", says)];
/** In milliseconds: this process was there all the time, or has just come. */
const [steady, fresh] = [60_000, 59_000];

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

  test(`${engine}: work with two times a day that is gone at noon keeps its evening, and a time that was left out counts for the date`, async (t) => {
    const { open, rows, ask } = await prepareSchedules(t, engine, [acme]);
    let clock = new Date("2026-03-02T00:00:00Z");
    const store = await open(() => clock);
    let number = 0;
    const release = async (text: string, schedules: Readonly<Record<string, string>>) => {
      clock = new Date(`2026-${text.replace(" ", "T")}:00Z`);
      number += 1;
      const plan = planOf(`p${number}`, schedules);
      await store.decide(plan, 0);
      await store.fill(plan, times);
      return { plan, times, roles: new Map([["invoice.find", "robot"]]) };
    };
    const twice = { "invoice.find": "twice a day from 08:00" };
    const once = { "invoice.find": "day at 08:00" };
    const runs = await release("03-02 00:00", twice);
    clock = new Date("2026-03-02T08:00:00Z");
    await store.makeRuns(runs);
    await release("03-02 12:00", {});
    const again = await release("03-02 12:30", twice);
    const ran = "03-02 08:00 to 03-02 08:00";
    assert.deepEqual(await rows(), [`invoice.find | 03-02 20:00 | ${ran} | 0`]);
    // That run goes on until the next day, so two times are left out. A later hour begins the day after all the same.
    const [job] = (await ask("SELECT run FROM sys_schedule")) as [{ run: string }];
    await store.begin({ workspaceId: acme, name: "invoice.find", id: job.run });
    clock = new Date("2026-03-03T08:00:00Z");
    await store.makeRuns(again);
    // An evening is added on a day that had its run, so that day stays without it. Also if it is gone for an hour after that.
    await release("03-03 08:01", once);
    await release("03-03 09:00", twice);
    await release("03-03 10:00", {});
    const last = await release("03-03 11:00", twice);
    assert.deepEqual(await rows(), [`invoice.find | 03-04 08:00 | ${ran} | began | 2`]);
    // It is gone over its time and comes back. The new plan decides already, and nobody has come to this company yet.
    await release("03-04 07:00", {});
    clock = new Date("2026-03-04T09:00:00Z");
    const back = planOf("p99", twice);
    await store.decide(back, 0);
    await ask("DELETE FROM sys_job");
    assert.equal((await store.makeRuns({ ...last, plan: back })).made, 0);
    await store.fill(back, times);
    assert.deepEqual(await rows(), [`invoice.find | 03-04 20:00 | ${ran} | began | 2`]);
    await release("03-04 20:01", { "invoice.find": "day at 23:00" });
    assert.deepEqual(await rows(), [`invoice.find | 03-04 23:00 | ${ran} | began | 2`]);
  });

  test(`${engine}: (S) the release that was seen first later decides, and an older one only when nobody of a newer one is left`, async (t) => {
    const { open, runs, silent, ask } = await prepareSchedules(t, engine, [acme]);
    const store = await open();
    const { database } = store;
    const decides = async () => (await ask("SELECT plan FROM sys_plan_now"))[0]?.["plan"];
    for (const [id, plan] of [
      [a, one],
      [b, two],
      [c, three],
    ] as const) {
      await runs(database, id, plan.id);
      assert.equal(await store.decide(plan, 0), "not done");
      await pause(5);
    }
    // A process of the release before knows nothing of plans. It counts as one without.
    await runs(database, idOf(704));
    await store.fill(three, times);
    // The newest crashes. For a minute nothing changes, and then the second takes over, and not the oldest.
    for (const [seconds, steadyMs, first, second] of [
      [50, steady, "another", "another"],
      [61, fresh, "another", "another"], // An outage: whoever has just come back may not say that another one is gone.
      [61, steady, "another", "not done"],
    ] as const) {
      await silent(c, seconds);
      assert.deepEqual([await store.decide(one, steadyMs), await store.decide(two, steadyMs)], [first, second]);
    }
    assert.equal(await decides(), "p2");
    // After a stop nobody waits, and a server that starts two days later changes nothing.
    await withdraw(database, c);
    await withdraw(database, b);
    assert.equal(await store.decide(one, 0), "not done");
    await runs(database, c, three.id);
    assert.deepEqual([await store.decide(three, 0), await store.decide(one, steady)], ["not done", "another"]);
    assert.equal(await decides(), "p3");
    // What says the same as an earlier one has a plan of its own, and is the newest.
    await pause(5);
    await runs(database, b, "p0");
    assert.equal(await store.decide(planOf("p0", says), 0), "not done");
    assert.equal(await store.decide(three, steady), "another");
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

  test(`${engine}: (S) a new plan gets its turn within two seconds while ten connections make runs without a pause`, async (t) => {
    const { open, runs } = await prepareSchedules(t, engine, [acme]);
    const [busy, next] = [await open(undefined, 10), await open()];
    await runs(busy.database, a, one.id);
    await busy.decide(one, 0);
    await busy.fill(one, times);
    let goesOn = true;
    const roles = new Map([["invoice.find", "robot"]]);
    const all = Array.from({ length: 10 }, async () => {
      while (goesOn) {
        await busy.makeRuns({ plan: one, times, roles });
      }
    });
    await pause(200);
    const began = performance.now();
    const answer = await next.decide(two, 0).finally(() => {
      goesOn = false;
    });
    const took = performance.now() - began;
    await Promise.all(all);
    assert.ok(answer === "not done" && took < 2_000, `${answer} after ${took} ms`);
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

  test(`${engine}: (S) a company has its rows from the moment it is there, also while the first plan begins to decide`, async (t) => {
    const { open, ask, rows } = await prepareSchedules(t, engine, []);
    const store = await open(undefined, 4);
    const companies = Array.from({ length: 30 }, (_, index) => idOf(index + 1));
    // The first is made before any plan has decided, and the others at the same time as the plan.
    await addLocalRow(store.database, companies[0] ?? "", times);
    assert.deepEqual(await rows(), []);
    const starts = async () => {
      await store.decide(one, 0);
      await store.fill(one, times);
    };
    await Promise.all([starts(), ...companies.slice(1).map((id) => addLocalRow(store.database, id, times))]);
    await store.fill(one, times);
    assert.equal((await rows()).length, 30);
    // By a command of an older release: the list of the plan that decides counts. Twice changes nothing.
    await store.decide(planOf("p9", { ...says, "invoice.count": "30 minutes" }), 0);
    await addLocalRow(store.database, birch, times);
    await addLocalRow(store.database, birch, times);
    const of = `workspace_id = '${birch}'`;
    assert.deepEqual(
      (await rows(of)).map((row) => row.split(" | ")[0]),
      ["invoice.count", "invoice.find"],
    );
    // If its rows cannot be made, there is no company either.
    const broken = { ...times, firstAfter: () => assert.fail("No such time.") };
    await assert.rejects(addLocalRow(store.database, acme, broken), /No such time/);
    assert.deepEqual(await ask(`SELECT state FROM sys_workspace WHERE workspace_id = '${acme}'`), []);
  });
}
