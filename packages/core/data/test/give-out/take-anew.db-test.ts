// Records that were there before their collection gave anything out get the rows that they would have had from the beginning.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Database, stored } from "@unpublished/database";
import { takeAnew } from "../../src/give-out/give-out.ts";
import { acme, birch, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { bookings, deskOn, hours, lastSummer, model, refusalOf } from "./support/bookings.ts";

const [red, blue, pool, opera] = [1, 2, 3, 4].map(idOf) as [string, string, string, string];
const [one, two, three, four, five] = [11, 12, 13, 14, 15].map(idOf) as [string, string, string, string, string];
const things = [
  ...[red, blue].map((id) => ({ collection: "tent", id })),
  ...[{ collection: "pool", id: pool, values: { size: 10, tables: 4 } }],
  { collection: "event", id: opera },
];
const entries = { booking: "tak_tent", loan: "tak_pool", place: "tak_place" } as const;

async function anewDesk(t: Parameters<typeof bookings>[0]) {
  const desk = await bookings(t);
  const { others, tables } = desk;
  const anew = (name: keyof typeof entries, ids: readonly string[], database: Database = others) =>
    takeAnew(
      { database, model, tables },
      { workspaceId: acme, collection: { owner: "app", id: `col_${name}` }, entry: entries[name], ids },
    );
  /** As before anything was given out. */
  const forget = () =>
    others.transaction(acme, ({ build, run }) => run(build.deleteFrom("sys_taken").where("workspace_id", "=", acme)));
  await desk.add(acme, things);
  return { ...desk, anew, forget };
}

test(`${engine}: each record gets the row that it would have had from the beginning, and does not change itself`, async (t) => {
  const { add, rows, others, anew, forget, book, lend, make, move, remove, restore } = await anewDesk(t);
  await book(one, red, hours(8, 10));
  await book(two, red, hours(12), {});
  await book(three, null, hours(8, 10));
  await book(four, blue, lastSummer(8, 10));
  await book(five, blue, hours(8, 10));
  await move(five, "cancel");
  await book(idOf(16), blue, hours(20, 22));
  await remove("booking", idOf(16));
  await lend(idOf(21), pool, 3, hours(8, 10));
  await make("place", { id: idOf(31), event: opera, seat: "\u00c112" });
  const [booked, all] = [[one, two, three, four, five, idOf(16)], await rows(acme)];
  assert.equal(all["sys_taken"]?.length, 5);
  await add(birch, things);
  await others.transaction(birch, ({ build, run }) =>
    run(
      build.insertInto("sys_taken").values({
        ...{ workspace_id: birch, record: one, entry: "app.tak_tent", thing: red, counts_with: "thing", amount: 1 },
      }),
    ),
  );
  const ofBirch = await rows(birch);

  await forget();
  const anewAll = async () => {
    await anew("booking", booked);
    await anew("loan", [idOf(21)]);
    await anew("place", [idOf(31)]);
  };
  await anewAll();
  const after = await rows(acme);
  // Only the count of turns of what was taken rises.
  const still = ({ sys_record: records = [], ...others }: typeof after) => ({
    ...others,
    sys_record: records.map(({ turn: _, ...row }) => row),
  });
  assert.deepEqual(still(after), still(all));
  await anewAll();
  assert.deepEqual(await rows(acme), after, "a second time changes nothing");
  assert.deepEqual(await rows(birch), ofBirch);
  assert.deepEqual(await refusalOf(book(idOf(17), red, hours(9, 11))), { [idOf(17)]: ["tent", "period"] });
  await book(idOf(18), blue, hours(21, 23));
  assert.deepEqual(await refusalOf(restore("booking", idOf(16))), { [idOf(16)]: ["tent", "period"] });
});

test(`${engine}: a row goes whose record is gone, and one of another tent is put right`, async (t) => {
  const { add, others, takenIn, anew } = await anewDesk(t);
  const values = { tent: red, period: hours(8, 10), status: "st_open" };
  await add(acme, [{ collection: "booking", id: one, values }]);
  const wrong = { workspace_id: acme, entry: "app.tak_tent", thing: blue, counts_with: "thing", amount: 1 };
  const other = { ...wrong, entry: "app.tak_other", record: two };
  await others.transaction(acme, ({ build, run }) =>
    run(build.insertInto("sys_taken").values([{ ...wrong, record: one }, { ...wrong, record: two }, other])),
  );
  await anew("booking", [one, two]);
  assert.deepEqual(await takenIn(), [
    [one, "app.tak_tent", red, hours(8, 10).start, hours(8, 11).end],
    [two, "app.tak_other", blue, null, null],
  ]);
});

test(`${engine}: (S) an old seat with white space around it stays taken when somebody changes its place`, async (t) => {
  const { add, anew, make, change } = await anewDesk(t);
  const old = (id: string, seat: string) => ({ collection: "place", id, values: { event: opera, seat } });
  await add(acme, [old(one, " A12"), old(two, " "), old(three, "")]);
  await anew("place", [one, two, three]);
  const again = (id: string) => refusalOf(make("place", { id, event: opera, seat: "A12" }));
  assert.deepEqual(await again(four), { [four]: ["event", "seat"] });
  // It is worked out from the record once more, because it moves to another event and back.
  await add(acme, [{ collection: "event", id: idOf(5) }]);
  await change(one, { event: idOf(5) }, "place");
  await change(one, { event: opera }, "place");
  assert.deepEqual(await again(five), { [five]: ["event", "seat"] });
});

test(`${engine}: (S) whoever books or changes something at the same moment is saved before, or waits and sees the row`, async (t) => {
  const { add, database, tables, takenIn, anew, book, change } = await anewDesk(t);
  const values = { tent: red, period: hours(8, 10), status: "st_open" };
  await add(acme, [{ collection: "booking", id: one, values }]);
  const written = Promise.withResolvers<void>();
  const mayEnd = Promise.withResolvers<void>();
  const held: Database = {
    ...database,
    transaction: (workspace, work, options) =>
      database.transaction(
        workspace,
        async (session) => {
          const answer = await work(session);
          written.resolve();
          await mayEnd.promise;
          return answer;
        },
        options,
      ),
  };
  const ending = anew("booking", [one], held);
  await written.promise;
  const answers: string[] = [];
  const noted = async (name: string, work: Promise<unknown>) => {
    const answer = await refusalOf(work);
    answers.push(name);
    return answer;
  };
  const booking = noted("booked", book(two, red, hours(9, 11)));
  const changing = noted("changed", change(one, { period: hours(9, 10) }));
  // Another tent does not wait, so both of them had the time to be saved.
  const beside = deskOn({ database, tables, from: 600_000 });
  await beside.book(three, blue, hours(8, 10));
  await beside.book(four, blue, hours(12, 13));
  assert.deepEqual(answers, []);
  mayEnd.resolve();
  await ending;
  assert.deepEqual(await booking, { [two]: ["tent", "period"] });
  assert.equal(await changing, "saved");

  // The other way round: the change is there first, and is not saved yet.
  const row = [one, "app.tak_tent", red, hours(20, 21).start, hours(20, 22).end];
  const table = tables.find(({ collection }) => collection?.id === "col_booking")?.name ?? "";
  const locked = Promise.withResolvers<void>();
  const waits = Promise.withResolvers<void>();
  const older = database.transaction(acme, async ({ build, lock, run }) => {
    await lock(table, [one]);
    locked.resolve();
    await waits.promise;
    const [period_start, period_end] = [hours(20).start, hours(20, 21).end].map((at) => stored("datetime", String(at)));
    const own = build.updateTable(table).set({ period_start, period_end });
    await run(own.where("workspace_id", "=", acme).where("id", "=", one));
  });
  await locked.promise;
  const late = anew("booking", [one]);
  waits.resolve();
  await Promise.all([older, late]);
  assert.deepEqual(
    (await takenIn()).filter(([record]) => record === one),
    [row],
  );
});
