// A tent goes to one booking at a time, whatever way it is saved.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stored } from "@unpublished/database";
import { acme, birch, idOf } from "../save/support/desk.ts";
import { engine } from "../support/database.ts";
import { bookings, changeIn, deskOn, hours, lastSummer, refusalOf, withoutTakes } from "./support/bookings.ts";

const [lodge, dome, igloo] = [1, 2, 3].map(idOf) as [string, string, string];
const [one, two, three, four, five] = [11, 12, 13, 14, 15].map(idOf) as [string, string, string, string, string];
const tents = [lodge, dome, igloo].map((id) => ({ collection: "tent", id }));
const both = ["tent", "period"];
/** With the hour for cleaning. */
const row = (id: string, tent: string, from: number, to: number) => [
  ...[id, "app.tak_tent", tent, hours(from).start, hours(to + 1).start],
];

test(`${engine}: (S) each way of saving a booking gives the tent out or takes it back, and is refused while somebody has it`, async (t) => {
  const { add, rows, takenIn, book, change, move, remove, restore, sort, others } = await bookings(t);
  await add(acme, tents);
  await book(one, lodge, hours(8, 10));
  assert.deepEqual(await takenIn(), [row(one, lodge, 8, 10)]);
  /** Refused, and nothing is different afterwards. */
  const refused = async (what: string, work: () => Promise<unknown>, expected: unknown) => {
    const before = await rows(acme);
    assert.deepEqual(await refusalOf(work()), expected, what);
    assert.deepEqual(await rows(acme), before, what);
  };
  await refused("a new one while it is cleaned", () => book(two, lodge, hours(10, 12)), { [two]: both });
  await book(two, lodge, hours(11, 12));
  await refused("a longer one", () => change(one, { period: hours(8, 11) }), { [one]: both });
  await refused("another tent", () => change(two, { tent: lodge, period: hours(9, 12) }), { [two]: both });
  await change(two, { tent: dome, period: hours(8, 10) });
  assert.deepEqual(await takenIn(), [row(one, lodge, 8, 10), row(two, dome, 8, 10)]);
  const inRepair = () => sort(({ data }) => data("repair").create({ id: five, tent: dome, period: hours(9) }));
  await refused("a repair of a tent that is booked", inRepair, { [five]: both });

  await move(one, "cancel");
  await book(three, lodge, hours(9, 12));
  await refused("a canceled one that counts again", () => move(one, "reopen"), { [one]: both });
  await remove("booking", three);
  await move(one, "reopen");
  await refused("a deleted one that comes back", () => restore("booking", three), { [three]: both });
  await remove("booking", one);
  await restore("booking", three);
  assert.deepEqual(await takenIn(), [row(two, dome, 8, 10), row(three, lodge, 9, 12)]);

  // Too much is given out by now, by whatever mistake. Another change of the booking is none of it.
  await others.transaction(acme, ({ build, run }) => {
    const at = { starts_at: stored("datetime", hours(9).start), ends_at: null };
    return run(
      build
        .insertInto("sys_taken")
        .values({ workspace_id: acme, record: four, entry: "x", thing: lodge, counts_with: "thing", amount: 1, ...at }),
    );
  });
  await change(three, { note: "with a dog" });
  await change(three, { period: hours(9, 11) });
  await refused("more of it", () => change(three, { period: hours(9, 13) }), { [three]: both });
  await book(five, null, hours(9, 11));
});

test(`${engine}: (S) what comes back asks for its tent again, but not for what is over`, async (t) => {
  const { add, takenIn, book, change, remove, restore } = await bookings(t);
  const [kim, lee] = [21, 22].map(idOf) as [string, string];
  await add(acme, [...tents, ...[kim, lee].map((id) => ({ collection: "customer", id }))]);
  // Of a day that is over, somebody else has it by now.
  await book(one, lodge, lastSummer(8, 10));
  await remove("booking", one);
  await book(two, lodge, lastSummer(8, 10));
  await restore("booking", one);

  // A tent comes back, and its two bookings get it again. One of them has moved into the time of the other.
  await book(three, dome, hours(8, 10));
  await book(four, dome, hours(12, 14));
  await remove("tent", dome);
  assert.equal((await takenIn()).filter(([, , tent]) => tent === dome).length, 0);
  await change(four, { period: hours(9, 14) });
  assert.deepEqual(await refusalOf(restore("tent", dome)), { [three]: both, [four]: both });
  await change(four, { period: hours(12, 14) });
  await restore("tent", dome);
  assert.deepEqual(
    (await takenIn()).filter(([, , tent]) => tent === dome),
    [row(three, dome, 8, 10), row(four, dome, 12, 14)],
  );
  // The same with a tent whose bookings met only on a day that is over.
  await book(idOf(31), igloo, lastSummer(8, 10));
  await book(idOf(32), igloo, lastSummer(12, 14));
  await remove("tent", igloo);
  await change(idOf(32), { period: lastSummer(9, 14) });
  await restore("tent", igloo);

  // A customer takes the bookings along, and somebody else has one of the tents when they come back.
  await book(idOf(41), lodge, hours(8, 10), { customer: kim });
  await book(idOf(42), lodge, hours(12, 14), { customer: kim });
  await remove("customer", kim);
  await book(idOf(43), lodge, hours(13, 14));
  assert.deepEqual(await refusalOf(restore("customer", kim)), { [idOf(42)]: both });
  await remove("booking", idOf(43));
  await restore("customer", kim);

  // Many at once, each with a tent of its own.
  const many = Array.from({ length: 490 }, (_, index) => ({ tent: idOf(1000 + index), booking: idOf(2000 + index) }));
  await add(acme, [
    ...many.map(({ tent }) => ({ collection: "tent", id: tent })),
    ...many.map(({ tent, booking }) => ({
      ...{ collection: "booking", id: booking },
      values: { customer: lee, tent, period: hours(8, 10), status: "st_open" },
    })),
  ]);
  await remove("customer", lee);
  const before = await takenIn();
  await restore("customer", lee);
  const expected = [...before, ...many.map(({ tent, booking }) => row(booking, tent, 8, 10))];
  assert.deepEqual(
    await takenIn(),
    expected.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
  );
});

test(`${engine}: (S) one action counts as it stands at its end: bookings change places, and all of it is saved or nothing`, async (t) => {
  const { add, rows, sort, book, takenIn } = await bookings(t);
  const many = Array.from({ length: 21 }, (_, index) => idOf(1000 + index));
  await add(acme, [...tents, ...many.map((id) => ({ collection: "tent", id }))]);
  await book(one, lodge, hours(8, 10));
  await book(two, dome, hours(8, 10));
  await sort(async (part) => {
    await changeIn(part, one, { tent: dome });
    await changeIn(part, two, { tent: lodge });
  });
  assert.deepEqual(await takenIn(), [row(one, dome, 8, 10), row(two, lodge, 8, 10)]);
  // One gives it back, and another one takes it.
  await sort(async (part) => {
    await part.data("booking").create({ id: three, tent: lodge, period: hours(8, 10) });
    await changeIn(part, two, { period: hours(12, 14) });
  });
  const before = await rows(acme);
  const twice = (tent: string, other: string) =>
    sort(async ({ data }) => {
      await data("booking").create({ id: four, tent, period: hours(8, 10) });
      await data("booking").create({ id: five, tent: other, period: hours(8, 10) });
    });
  assert.deepEqual(await refusalOf(twice(igloo, igloo)), { [four]: both, [five]: both });
  assert.deepEqual(await refusalOf(twice(igloo, lodge)), { [five]: both }, "one of the two is taken");
  const bookAll = (count: number) =>
    sort(async ({ data }) => {
      for (const [index, tent] of many.slice(0, count).entries()) {
        await data("booking").create({ id: idOf(2000 + index), tent, period: hours(8, 10) });
      }
    });
  assert.equal(await refusalOf(bookAll(21)), "input.invalid");
  assert.deepEqual(await rows(acme), before);
  await bookAll(20);
});

test(`${engine}: (S) a tent of another company with the same ID is another tent, and nobody else pays for the look`, async (t) => {
  const { add, others, tables, book, takenIn, change } = await bookings(t);
  await add(acme, tents);
  await add(birch, tents);
  const theirs = deskOn({ database: others, tables, from: 400_000, workspace: birch });
  await book(one, lodge, hours(8, 10));
  await theirs.book(one, lodge, hours(8, 10));
  assert.deepEqual(await takenIn(birch), await takenIn());
  assert.deepEqual(await refusalOf(theirs.book(two, lodge, hours(8, 10))), { [two]: both });

  /** The statements that a desk sends. */
  const heard = (desk: Pick<typeof others, "transaction">): readonly [typeof others, string[]] => {
    const sent: string[] = [];
    const noted = <Q extends { compile(): { readonly sql: string } }>(query: Q): Q => {
      sent.push(query.compile().sql);
      return query;
    };
    const database: typeof others = {
      ...others,
      transaction: (workspace, work, ...more) =>
        desk.transaction(
          workspace,
          (session) =>
            work({
              ...session,
              run: (query) => session.run(noted(query)),
              rows: (query, shape) => session.rows(noted(query), shape),
            }),
          ...more,
        ),
    };
    return [database, sent];
  };
  const [database, sent] = heard(others);
  const busy = deskOn({ database, tables, from: 600_000 });
  await change(one, { note: "a" });
  await busy.change(one, { note: "b" });
  assert.deepEqual(
    sent.filter((text) => /sys_taken|turn/u.test(text)),
    [],
  );
  await busy.change(one, { period: hours(8, 9) });
  assert.equal(sent.filter((text) => /sys_taken/u.test(text)).length, 3, "read, removed and written");
  // The same app without `takes`: a booking is a record like any other.
  sent.length = 0;
  const free = deskOn({ database, tables, from: 700_000, of: withoutTakes });
  await free.book(three, lodge, hours(8, 10));
  assert.deepEqual(
    sent.filter((text) => /sys_taken|turn/u.test(text)),
    [],
  );
});
