// A seat of an event goes to one place, however somebody writes it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stored } from "@unpublished/database";
import { acme, birch, idOf } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";
import { bookings, deskOn, hours, model, refusalOf } from "./support/bookings.ts";

const [opera, ballet, lodge] = [1, 2, 3].map(idOf) as [string, string, string];
const [one, two, three, four, five] = [11, 12, 13, 14, 15].map(idOf) as [string, string, string, string, string];
const things = [...[opera, ballet].map((id) => ({ collection: "event", id })), { collection: "tent", id: lodge }];
const both = ["event", "seat"];

test(`${engine}: (S) a seat is given out once, in whatever spelling, and apart from all else of the event`, async (t) => {
  const { add, rows, others, tables, make, change, remove, restore, sort } = await bookings(t);
  await add(acme, things);
  await add(birch, things);
  const place = (id: string, seat: string | null, event = opera) => make("place", { id, event, seat });
  await place(one, "A12");
  for (const spelling of ["A12", "a12", "\u00c112"]) {
    assert.deepEqual(await refusalOf(place(two, spelling)), { [two]: both }, spelling);
  }
  await change(one, { seat: "a12" }, "place");
  await place(two, "A13");
  const before = await rows(acme);
  assert.deepEqual(await refusalOf(change(one, { seat: "a13" }, "place")), { [one]: both });
  assert.deepEqual(await rows(acme), before);

  await place(three, "A12", ballet);
  await make("meal", { id: idOf(21), event: opera, seat: "A12" });
  await make("gala", { id: idOf(22), event: opera });
  assert.deepEqual(await refusalOf(make("gala", { id: idOf(23), event: opera })), { [idOf(23)]: ["event"] });
  await deskOn({ database: others, tables, from: 400_000, workspace: birch }).make("place", {
    ...{ id: one, event: opera, seat: "A12" },
  });
  await make("box", { id: idOf(24), event: opera, side: "left" });
  await make("box", { id: idOf(25), event: opera, side: "right" });
  assert.deepEqual(await refusalOf(change(idOf(25), { side: "left" }, "box")), { [idOf(25)]: ["event", "side"] });

  // A seat for some hours, and one more to clean it.
  const sit = (id: string, seat: string, from: number, to: number) =>
    make("desk", { id, event: opera, seat, period: hours(from, to) });
  await sit(idOf(51), "D1", 8, 10);
  assert.deepEqual(await refusalOf(sit(idOf(52), "d1", 10, 12)), { [idOf(52)]: ["event", "period", "seat"] });
  await sit(idOf(52), "d1", 11, 12);
  await sit(idOf(53), "D2", 8, 10);

  // Two without a seat have none in common. One of them wants that of somebody else.
  await place(four, null);
  await place(five, null);
  assert.deepEqual(await refusalOf(change(five, { seat: "A13" }, "place")), { [five]: both });
  await remove("place", two);
  await change(five, { seat: "A13" }, "place");
  assert.deepEqual(await refusalOf(restore("place", two)), { [two]: both });

  // A tent has no value, and a seat has one. Each is found, also if one action asks for both.
  const tentAndSeat = (seat: string, from: number) =>
    sort(async ({ data }) => {
      await data("booking").create({ id: idOf(31), tent: lodge, period: hours(from, from + 1) });
      await data("place").create({ id: idOf(32), event: opera, seat });
      await data("place").create({ id: idOf(33), event: opera, seat: `${seat}b` });
    });
  await make("booking", { id: idOf(30), tent: lodge, period: hours(8, 10) });
  assert.deepEqual(await refusalOf(tentAndSeat("B1", 8)), { [idOf(31)]: ["tent", "period"] });
  assert.deepEqual(await refusalOf(tentAndSeat("a12", 12)), { [idOf(32)]: both });
  await tentAndSeat("B1", 12);

  const longest = "\u{1d518}".repeat(256); // 512 as the field counts them, and as long as they can be in bytes.
  await place(idOf(41), longest);
  assert.deepEqual(await refusalOf(place(idOf(42), longest)), { [idOf(42)]: both });
  await place(idOf(43), "\u4e2d".repeat(512));
});

test(`${engine}: what somebody asks for is found by the index, without reading all that was ever given out`, async (t) => {
  const { database, tables, planOf, renewStatistics } = await databaseFor(t, model);
  const desk = deskOn({ database, tables, from: 200_000 });
  const pool = idOf(4);
  await desk.make("tent", { id: lodge });
  await desk.make("event", { id: opera });
  await desk.make("pool", { id: pool, size: 10, tables: 1 });
  // Bookings and loans of long ago, and an event that has no period and many seats.
  const old = (days: number) => stored("datetime", new Date(Date.UTC(2000, 0, days)).toISOString());
  const rows = Array.from({ length: 6_000 }, (_, index) => {
    const always = { workspace_id: acme, record: idOf(10_000 + index), entry: "x", amount: 1 };
    const time = { starts_at: old(index), ends_at: old(index + 1) };
    return [
      { ...always, ...time, thing: lodge, counts_with: "thing", value: null },
      { ...always, ...time, thing: pool, counts_with: "app.fld_size", value: null },
      { ...always, thing: opera, counts_with: "app.tak_place", value: `s${index}`, starts_at: null, ends_at: null },
    ][index % 3];
  });
  await database.transaction(acme, async ({ build, run }) => {
    for (let from = 0; from < rows.length; from += 1_000) {
      await run(
        build.insertInto("sys_taken").values(rows.slice(from, from + 1_000).filter((row) => row !== undefined)),
      );
    }
  });
  await renewStatistics("sys_taken");
  const plans: string[] = [];
  const asked: Parameters<typeof planOf>[1][] = [];
  const heard: typeof database = {
    ...database,
    transaction: (workspace, work, ...more) =>
      database.transaction(
        workspace,
        (session) =>
          work({
            ...session,
            rows: (query, shape) => {
              if (/from .sys_taken. where .workspace_id. = \S+ and .thing./u.test(query.compile().sql)) {
                asked.push(query);
              }
              return session.rows(query, shape);
            },
          }),
        ...more,
      ),
  };
  const busy = deskOn({ database: heard, tables, from: 300_000 });
  await busy.book(one, lodge, hours(8, 10));
  await busy.lend(two, pool, 1, hours(8, 10));
  await busy.make("place", { id: three, event: opera, seat: "new" });
  for (const statement of asked) {
    plans.push(await planOf(acme, statement));
  }
  // Each search goes as deep into the index as it can: to the end for a tent and for chairs, and to the value for a seat.
  const depthOf: Readonly<Record<typeof engine, (plan: string) => string[]>> = {
    postgres: (plan) =>
      plan
        .split("\n")
        .filter((line) => line.includes("Index Cond"))
        .map((line) => (/ends_at/u.test(line) ? "end" : /\(value\)::text =/u.test(line) ? "value" : "less")),
    // The length of the part of the key that is used: `ends_at` has 8 bytes, and the four before it 2,845.
    mariadb: (plan) => [/ 2853 /u.test(plan) ? "end" : / 2845 /u.test(plan) ? "value" : "less"],
  };
  const deep = { postgres: ["end", "end"], mariadb: ["end"] }[engine];
  assert.deepEqual(plans.map(depthOf[engine]), [deep, deep, ["value"]], plans.join("\n"));
});
