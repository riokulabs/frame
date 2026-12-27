// One page after the other: each goes on where the last one ended (RFC 27 rules 19 to 24).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Database, stored } from "@unpublished/database";
import { engine, onceOf } from "../support/database.ts";
import { acme, birch, idOf, member, numbersOf, readsOf } from "./support/desk.ts";
import { asker, deskFor, fill, model, names, pagesOf, small } from "./support/paged.ts";

const once = onceOf(test);

const invalid = { code: "data.page_mark_invalid", fields: [] };

test(`${engine}: RFC 27 rules 20 to 22: the pages of 300 tickets hold each one once, in the order of the list`, async (t) => {
  const own = await deskFor(t);
  await own.database.transaction(acme, (session) => fill(session, 300));
  const orders = [[], ["-id"], ["weight"], ["-weight", "due"], ["due"], ["-due"], ["shelf", "-due"], ["-shelf", "id"]];
  const others = [["badge"], ["-badge", "weight"], ["priority", "-shelf"], ["-priority", "shelf", "-weight"]];
  for (const sort of [...orders, ...others]) {
    const question = { select: ["number"], sort };
    const whole: number[] = [];
    for (let offset = 0; offset < 300; offset += 100) {
      whole.push(...numbersOf((await own.find(asker, { ...question, limit: 100, offset })).records));
    }
    assert.equal(new Set(whole).size, 300, sort.join());
    assert.deepEqual((await pagesOf(own, { ...question, limit: 37 })).flat(), whole, sort.join());
  }
});

test(`${engine}: RFC 27 rules 17, 18 and 22: empty and unknown values have their place on every page`, async (t) => {
  const own = await deskFor(t);
  const visit = (hour: number) => ({
    visit_local: stored("localDatetime", "2026-05-01T12:00:00"),
    ...{ visit_zone: "UTC", visit_utc: stored("datetime", `2026-05-01T${hour}:00:00.123Z`) },
  });
  const [wait, done] = [{ status: "st_wait" }, { status: "st_done" }];
  await own.saveIn(
    acme,
    small(
      ...[{ ...wait, badge: 5 }, wait, { badge: 9 }, {}, { ...done, badge: 1 }, { ...wait, badge: 2, ...visit(14) }],
      ...[{ status: "st_new_b", badge: 3 }, { status: "st_new_a" }, {}, { ...done, ...visit(13) }, { badge: 4 }],
    ),
  );
  for (const [sort, wanted] of [
    [
      ["status", "badge"],
      [4, 9, 11, 3, 2, 6, 1, 10, 5, 8, 7],
    ],
    [
      ["-status", "-badge"],
      [7, 8, 5, 10, 1, 6, 2, 3, 11, 9, 4],
    ],
    // After a field that goes down, the ID goes down as well (rule 16).
    [
      ["status", "-badge"],
      [3, 11, 9, 4, 1, 6, 2, 5, 10, 7, 8],
    ],
    [["visit"], [1, 2, 3, 4, 5, 7, 8, 9, 11, 10, 6]],
    [
      ["-visit", "badge"],
      [6, 10, 2, 4, 8, 9, 5, 7, 11, 1, 3],
    ],
  ] as const) {
    for (const limit of [1, 2, 3, 4]) {
      assert.deepEqual((await pagesOf(own, { sort, limit })).flat(), wanted, `${sort.join()} ${limit}`);
    }
  }
});

once(`${engine}: RFC 27 rule 24: a mark is good for one person, workspace, question and order (S)`, async (t) => {
  const own = await deskFor(t);
  await own.saveIn(acme, small({}, {}, {}, {}));
  await own.saveIn(birch, small({}, {}, {}, {}));
  const question = { sort: ["priority"], limit: 2 };
  const { next: after } = await own.find(asker, question);
  assert.ok(after !== undefined);
  const good = { ...question, after };
  assert.deepEqual(numbersOf((await own.find(asker, { ...good, limit: 1 })).records), [3]);
  const unreachable = { read: () => assert.fail("Something reached the server.") } as unknown as Database;
  const refused = (more: object, from: object = {}) =>
    assert.rejects(own.find(asker, { ...good, ...more }, { at: unreachable, ...from }), invalid);
  await refused({}, { asker: { kind: "member", member: idOf(77) } });
  await refused({}, { workspace: birch });
  await refused({ sort: ["-priority"] });
  await refused({ where: { field: "weight", op: "eq", value: 0 } });
  for (const mark of ["", idOf(2), `${after}A`, "x".repeat(100_000)]) {
    await refused({ after: mark });
  }
  // Another release has another order of the options, so the place means something else.
  const [tickets, customers] = model.collections;
  assert.ok(tickets && customers);
  const fields = tickets.fields.map((one) =>
    one.type === "enum" ? { ...one, options: one.options.toReversed() } : one,
  );
  await refused({}, { model: { ...model, collections: [{ ...tickets, fields }, customers] } });
  // Who may not read tickets hears that first.
  await assert.rejects(own.find([], good, { at: unreachable }), { code: "access.denied" });
});

once(`${engine}: RFC 27 rule 25: without a key there is no mark, and none is good (S)`, async (t) => {
  const own = await deskFor(t);
  await own.saveIn(acme, small({}, {}, {}));
  const { next: after } = await own.find(asker, { limit: 1 });
  const page = await own.find(asker, { limit: 1 }, { markKeys: [] });
  assert.deepEqual([page.more, "next" in page], [true, false]);
  await assert.rejects(own.find(asker, { limit: 1, after }, { markKeys: [] }), invalid);
});

once(
  `${engine}: RFC 27 rule 12: after a right is lost, the next page has nothing of it, with a good mark (S)`,
  async (t) => {
    const red = readsOf("ticket", names, (record) => record.team?.eq("red"));
    const blue = readsOf("ticket", names, (record) => record.team?.eq("blue"));
    const own = await deskFor(t, { red: [red], blue: [blue] });
    await own.saveIn(
      acme,
      small(...Array.from({ length: 12 }, (_, index) => ({ team: index % 2 === 0 ? "red" : "blue" }))),
    );
    const { records, next } = await own.find([member("red", "blue")], { limit: 4 });
    assert.deepEqual(numbersOf(records), [1, 2, 3, 4]);
    const later = await own.find([member("red")], { limit: 4, after: next });
    assert.deepEqual([numbersOf(later.records), later.more], [[5, 7, 9, 11], false]);
  },
);
