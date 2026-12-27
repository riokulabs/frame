// A pool has ten chairs. So many go to several loans at once, and never more.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { acme, birch, idOf } from "../save/support/desk.ts";
import { engine, onceOf } from "../support/database.ts";
import { bookings, changeIn, deskOn, hours, lastSummer, refusalOf } from "./support/bookings.ts";

const once = onceOf(test);

const [hall, yard, barn] = [1, 2, 3].map(idOf) as [string, string, string];
const [one, two, three, four] = [11, 12, 13, 14].map(idOf) as [string, string, string, string];
const all = ["pool", "period", "chairs"];
const pool = (id: string, size = 10) => ({ collection: "pool", id, values: { size, tables: 4 } });
const day = hours(8, 10);

once(
  `${engine}: (S) loans get chairs as long as there are enough, together with all else that takes chairs of the pool`,
  async (t) => {
    const { add, rows, lend, make, change, remove, restore, sort } = await bookings(t);
    await add(acme, [pool(hall), pool(yard), pool(barn, 50)]);
    await lend(one, hall, 6, day);
    const [row] = (await rows(acme))["sys_taken"] ?? [];
    assert.deepEqual([row?.["counts_with"], Number(row?.["amount"])], ["app.fld_size", 6]);
    assert.deepEqual(await refusalOf(lend(two, hall, 5, day)), { [two]: all });
    await lend(two, hall, 4, day);
    await lend(three, hall, 10, hours(10, 12));

    // Only the number of chairs changes.
    await change(two, { chairs: 3 }, "loan");
    const before = await rows(acme);
    assert.deepEqual(await refusalOf(change(one, { chairs: 8 }, "loan")), { [one]: all });
    assert.deepEqual(await rows(acme), before);
    await change(one, { chairs: 7 }, "loan");
    await remove("loan", two);
    assert.deepEqual(await refusalOf(lend(four, hall, 4, day)), { [four]: all });
    await make("visit", { id: idOf(21), pool: hall, period: day });
    assert.deepEqual(await refusalOf(restore("loan", two)), { [two]: all }, "a visit has one of its chairs");
    await remove("visit", idOf(21));
    await restore("loan", two);

    // No chair is left. Tables are counted apart, and so is the pool as a whole.
    const visit = { pool: hall, period: day };
    assert.deepEqual(await refusalOf(make("visit", { id: idOf(22), ...visit })), { [idOf(22)]: ["pool", "period"] });
    await make("dinner", { id: idOf(23), ...visit, covers: 4 });
    assert.deepEqual(await refusalOf(make("dinner", { id: idOf(24), ...visit, covers: 1 })), {
      [idOf(24)]: ["pool", "period", "covers"],
    });
    await make("closing", { id: idOf(25), ...visit });
    assert.deepEqual(await refusalOf(make("closing", { id: idOf(26), ...visit })), { [idOf(26)]: ["pool", "period"] });

    // One record takes both: a chair less makes no room for a table more.
    const party = idOf(41);
    await make("party", { id: party, pool: barn, period: day, chairs: 6, covers: 3 });
    await make("dinner", { id: idOf(42), pool: barn, period: day, covers: 1 });
    const wanted = refusalOf(change(party, { chairs: 5, covers: 4 }, "party"));
    assert.deepEqual(await wanted, { [party]: ["pool", "period", "covers"] });
    await change(party, { chairs: 20, covers: 2 }, "party");
    await remove("party", party);

    const both = (first: number, second: number) =>
      sort(async ({ data }) => {
        await data("loan").create({ id: idOf(31), pool: yard, period: day, chairs: first });
        await data("loan").create({ id: idOf(32), pool: yard, period: day, chairs: second });
      });
    assert.deepEqual(await refusalOf(both(6, 5)), { [idOf(31)]: all, [idOf(32)]: all });
    await both(6, 4);
    await lend(four, barn, 30, day); // 20 things are the most for one action, and this is one.

    const visits = (from: number, count: number) =>
      sort(async ({ data }) => {
        for (let number = from; number < from + count; number += 1) {
          await data("visit").create({ id: idOf(number), pool: yard, period: hours(12, 14) });
        }
      });
    await visits(100, 10);
    assert.deepEqual(await refusalOf(visits(110, 1)), { [idOf(110)]: ["pool", "period"] });
  },
);

once(`${engine}: (S) a pool that is made smaller takes nothing back, and gives out nothing more`, async (t) => {
  const { add, lend, change, remove, restore, sort } = await bookings(t);
  await add(acme, [pool(hall), pool(yard), pool(barn)]);
  await lend(one, hall, 5, hours(8, 12));
  await lend(two, hall, 4, hours(8, 12));
  await change(hall, { size: 6 }, "pool");
  await change(one, { note: "for the choir" }, "loan");
  await change(one, { period: hours(8, 11) }, "loan");
  assert.deepEqual(await refusalOf(change(two, { chairs: 5 }, "loan")), { [two]: all });
  await change(two, { chairs: 3 }, "loan");
  // The number at the end of the action counts, also if this action changes it.
  await sort(async (part) => {
    await part.data("loan").create({ id: three, pool: hall, period: hours(8, 11), chairs: 4 });
    await changeIn(part, hall, { size: 12 }, "pool");
  });

  // Both pools are deleted, and too small for what was lent. In one of them, that is over.
  await lend(idOf(21), yard, 8, lastSummer(8, 10));
  await lend(idOf(22), barn, 8, day);
  for (const id of [yard, barn]) {
    await change(id, { size: 5 }, "pool");
    await remove("pool", id);
  }
  await restore("pool", yard);
  assert.deepEqual(await refusalOf(restore("pool", barn)), { [idOf(22)]: all });
});

test(`${engine}: (S) whoever had to wait counts with the size that the pool has by then`, async (t) => {
  const { add, database, lend, change } = await bookings(t);
  await add(acme, [pool(hall)]);
  await lend(one, hall, 1, day);
  const [held, over] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  // Somebody else is just being given chairs, and gets none in the end.
  const other = database
    .transaction(acme, async (session) => {
      await session.lock("sys_record", [hall]);
      held.resolve();
      await over.promise;
      throw new Error("undone");
    })
    .catch(() => {});
  await held.promise;
  const waiting = refusalOf(change(one, { chairs: 8 }, "loan"));
  await pause(500); // By now it waits. If it came later, it would only read the new size at once.
  await change(hall, { size: 6 }, "pool");
  over.resolve();
  await other;
  assert.deepEqual(await waiting, { [one]: all });
});

once(`${engine}: (S) a pool of another company with the same ID counts for nothing`, async (t) => {
  const { add, others, tables, lend } = await bookings(t);
  await add(acme, [pool(hall)]);
  await add(birch, [pool(hall, 100)]);
  const theirs = deskOn({ database: others, tables, from: 400_000, workspace: birch });
  await theirs.lend(one, hall, 50, day);
  assert.deepEqual(await refusalOf(lend(one, hall, 11, day)), { [one]: all });
  await lend(one, hall, 10, day);
  await theirs.lend(two, hall, 50, day);
});
