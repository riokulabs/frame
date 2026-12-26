// The runs of work at fixed times on both servers (RFC 43 rules 88 to 94). The test gives the clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { openDatabase, openPool, poolOf } from "../../src/connect/connect.ts";
import { jobStoreOf, tableOf } from "../../src/jobs/jobs.ts";
import { beginRun, makeRuns } from "../../src/schedules/due.ts";
import { scheduleStoreOf } from "../../src/schedules/schedules.ts";
import { inTransaction } from "../../src/transaction/transaction.ts";
import { engines } from "../support/empty-database.ts";
import { planOf, prepareSchedules, times } from "../support/schedules.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { goesAwayAt } from "../support/tables-on-server.ts";

const morning = planOf("one", { "invoice.find": "day at 08:00" });
const roles = new Map([["invoice.find", "robot"]]);
const runs = { plan: morning, times, roles };

for (const engine of engines) {
  /** A store whose clock the test sets, with the rows of this plan since 2 March 2026, 00:00. */
  const desk = async (t: Parameters<typeof prepareSchedules>[0], companies = [acme], plan = morning) => {
    let clock = new Date("2026-03-02T00:00:00Z");
    const world = await prepareSchedules(t, engine, companies);
    const now = () => clock;
    const store = await world.open(now);
    assert.equal(await store.decide(plan, 0), "not done");
    await store.fill(plan, times);
    assert.equal(await store.decide(plan, 0), "done");
    const at = (text: string) => {
      clock = new Date(`2026-${text.replace(" ", "T")}:00Z`);
    };
    const run = async () => {
      const [job] = (await world.ask("SELECT run FROM sys_schedule")) as [{ run: string }];
      return { workspaceId: acme, name: "invoice.find", id: job.run };
    };
    return { ...world, store, at, now, run, jobStore: jobStoreOf(store.database, now) };
  };

  test(`${engine}: (S) three servers make what is due at the same moment, one run for each of 1,201 companies`, async (t) => {
    const companies = Array.from({ length: 1_201 }, (_, index) => idOf(index + 1));
    const { at, open, now, jobs, rows } = await desk(t, companies);
    const stores = [await open(now), await open(now), await open(now)];
    const makeAll = async (store: (typeof stores)[number]) => {
      let made = 0;
      for (let isMore = true; isMore; ) {
        const answer = await store.makeRuns(runs);
        made += answer.made;
        isMore = answer.isMore;
      }
      return made;
    };
    at("03-02 07:59");
    assert.deepEqual(await Promise.all(stores.map(makeAll)), [0, 0, 0]);
    at("03-02 08:00");
    await Promise.all(stores.map(makeAll));
    // One that found another's rows locked can end early. The next second finds the rest.
    await Promise.all(stores.map(makeAll));
    const made = await jobs();
    assert.deepEqual([made.length, new Set(made.map((job) => job["workspace_id"])).size], [1_201, 1_201]);
    assert.equal(new Set(made.map(({ request }) => request)).size, 1_201);
    const [{ asker, input, state } = {}] = made;
    const read = (value: unknown) => (typeof value === "string" ? JSON.parse(value) : value);
    assert.deepEqual([read(asker), state], [{ kind: "system", role: "robot" }, "waiting"]);
    assert.deepEqual(read(input), { first: "2026-03-02T08:00:00.000Z", last: "2026-03-02T08:00:00.000Z" });
    const row = "invoice.find | 03-03 08:00 | 03-02 08:00 to 03-02 08:00 | 0";
    assert.deepEqual(new Set(await rows()), new Set([row]));
  });

  test(`${engine}: (S) a connection that is cut in the middle leaves neither the run nor a new next time`, async (t) => {
    const { at, store, jobs, rows, options, now } = await desk(t);
    at("03-02 08:00");
    const before = await rows();
    // The schedule has been written by then, and the run is on its way.
    const away = await openDatabase({ ...(await goesAwayAt(t, options, "INSERT INTO sys_job", true)), max: 1 });
    await assert.rejects(scheduleStoreOf(away, now).makeRuns(runs), { name: "DatabaseError" });
    await away.close();
    assert.deepEqual([await rows(), await jobs()], [before, []]);
    assert.deepEqual(await store.makeRuns(runs), { made: 1, isMore: false });
  });

  test(`${engine}: a run that is over is followed by a new one, one that waits stands for more, and during one that goes on, times are left out`, async (t) => {
    const { at, store, jobStore, rows, jobs, run } = await desk(t);
    const make = async (text: string) => {
      at(text);
      await store.makeRuns(runs);
      return { row: (await rows())[0], jobs: (await jobs()).map(({ state, input }) => [state, JSON.stringify(input)]) };
    };
    const line = (next: string, due: string, rest: string) => `invoice.find | ${next} 08:00 | ${due} | ${rest}`;
    // Nobody ran for three days: one run for all of them.
    assert.equal((await make("03-04 09:00")).row, line("03-05", "03-02 08:00 to 03-04 08:00", "0"));
    // It waits still, also when it was parked, or put back because there was no connection before its code.
    const waits = await make("03-05 08:00");
    assert.deepEqual([waits.row, waits.jobs.length], [line("03-06", "03-02 08:00 to 03-05 08:00", "0"), 1]);
    assert.match(String(waits.jobs[0]?.[1]), /2026-03-05T08:00/);
    const take = async () => (await jobStore.take(acme, 1))[0] ?? assert.fail();
    await jobStore.putBack(await take(), 0);
    await jobStore.wakeDue();
    assert.equal((await make("03-06 08:00")).row, line("03-07", "03-02 08:00 to 03-06 08:00", "0"));
    await jobStore.park(await take());
    assert.equal((await make("03-07 08:00")).row, line("03-08", "03-02 08:00 to 03-07 08:00", "0"));
    await jobStore.wakeParked(["invoice.find"]);
    // Now its code begins. A second try gets the same, also after a stop that put it back.
    const due = { first: "2026-03-02T08:00:00.000Z", last: "2026-03-07T08:00:00.000Z" };
    const first = await take();
    assert.deepEqual(await store.begin(await run()), due);
    const left = await make("03-09 08:00");
    assert.deepEqual([left.row, left.jobs.length], [line("03-10", "03-02 08:00 to 03-07 08:00", "began | 2"), 1]);
    await jobStore.again(first, "job.failed", 0);
    await jobStore.wakeDue();
    assert.equal((await make("03-10 08:00")).row, line("03-11", "03-02 08:00 to 03-07 08:00", "began | 3"));
    const second = await take();
    assert.deepEqual(await store.begin(await run()), due);
    await jobStore.fail(second, "job.failed");
    assert.equal((await make("03-11 08:00")).row, line("03-12", "03-11 08:00 to 03-11 08:00", "0"));
    const third = await take();
    // The one before is not the last run any more, so what stands in its own row counts.
    assert.equal(await store.begin({ workspaceId: acme, name: "invoice.find", id: first.id }), undefined);
    await jobStore.done(third);
    const last = await make("03-12 08:00");
    assert.deepEqual(
      [last.row, last.jobs.map(([state]) => state)],
      [line("03-13", "03-12 08:00 to 03-12 08:00", "0"), ["failed", "waiting"]],
    );
  });

  test(`${engine}: (S) a time that comes while the code begins is in its run or left out, and never both`, async (t) => {
    const { at, store, open, now, rows, run } = await desk(t);
    const { database } = store;
    const other = await open(now);
    at("03-02 08:00");
    await store.makeRuns(runs);
    const id = await run();
    at("03-03 08:00");
    // The run is given one more time, and that is not saved yet. The code has to wait for it.
    let hasBegun = false;
    const beginning = await inTransaction(engine, poolOf(database), "transaction", async (query, work) => {
      await makeRuns(tableOf(engine, query, work, now), runs);
      const begins = other.begin(id).finally(() => {
        hasBegun = true;
      });
      await pause(200);
      assert.equal(hasBegun, false, "It did not wait.");
      return { begins };
    });
    const due = { first: "2026-03-02T08:00:00.000Z", last: "2026-03-03T08:00:00.000Z" };
    assert.deepEqual(await beginning.begins, due);
    // The other way round: the code begins, and that is not saved yet. The time is looked at again a second later.
    at("03-04 08:00");
    await inTransaction(engine, poolOf(database), "transaction", async (query, work) => {
      assert.deepEqual(await beginRun(tableOf(engine, query, work, now), id), due);
      assert.deepEqual(await other.makeRuns(runs), { made: 0, isMore: false });
    });
    await other.makeRuns(runs);
    assert.deepEqual(await rows(), ["invoice.find | 03-05 08:00 | 03-02 08:00 to 03-03 08:00 | began | 1"]);
  });

  test(`${engine}: (S) a run whose end is being saved when the next one is due is followed by one new run`, async (t) => {
    const { at, store, jobStore, options, jobs, rows, run } = await desk(t);
    at("03-02 08:00");
    await store.makeRuns(runs);
    await jobStore.take(acme, 1);
    await store.begin(await run());
    at("03-03 08:00");
    const ends = await openPool({ ...options, max: 1 });
    await ends.use(async ({ query }) => {
      await query("BEGIN", []);
      await query("DELETE FROM sys_job", []);
      // Nobody waits for it, and nothing is lost.
      assert.deepEqual(await store.makeRuns(runs), { made: 0, isMore: false });
      assert.deepEqual(await rows(), ["invoice.find | 03-03 08:00 | 03-02 08:00 to 03-02 08:00 | began | 0"]);
      await query("COMMIT", []);
    });
    await ends.close();
    assert.equal((await store.makeRuns(runs)).made, 1);
    assert.equal((await store.makeRuns(runs)).made, 0);
    assert.equal((await jobs()).length, 1);
  });

  test(`${engine}: (S) a suspended company gets nothing, and once it is active again, one run for all that it missed`, async (t) => {
    const { at, store, ask, jobs, rows } = await desk(t, [acme, birch]);
    await ask(`UPDATE sys_workspace SET state = 'suspended' WHERE workspace_id = '${acme}'`);
    for (const day of ["02", "03", "04"]) {
      at(`03-${day} 08:00`);
      await store.makeRuns(runs);
    }
    assert.deepEqual(
      (await jobs()).map((job) => job["workspace_id"]),
      [birch],
    );
    assert.equal((await rows(`workspace_id = '${acme}'`))[0], "invoice.find | 03-02 08:00 | no run | 0");
    await ask("UPDATE sys_workspace SET state = 'active'");
    await store.makeRuns(runs);
    assert.deepEqual(await rows(`workspace_id = '${acme}'`), [
      "invoice.find | 03-05 08:00 | 03-02 08:00 to 03-04 08:00 | 0",
    ]);
  });

  test(`${engine}: without a clock of a test, that of the database counts, whatever this computer says`, async (t) => {
    const { open, ask, jobs, ago, q } = await desk(t);
    const store = await open();
    await ask(`UPDATE sys_schedule SET ${q("next")} = ${ago(-1_800)}`);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 3_600_000 });
    assert.equal((await store.makeRuns(runs)).made, 0);
    await ask(`UPDATE sys_schedule SET ${q("next")} = ${ago(1)}`);
    t.mock.timers.setTime(Date.now() - 7_200_000);
    assert.equal((await store.makeRuns(runs)).made, 1);
    assert.equal((await jobs()).length, 1);
  });
}
