// One page after the other: each goes on where the last one ended (RFC 27 rules 19 to 24).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Database, stored } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { acme, birch, idOf, member, numbersOf, readsOf } from "./support/desk.ts";
import { asker, counted, deskFor, fill, model, names, pagesOf, small } from "./support/paged.ts";

/** In a plan: a comparison with the mark, or with its ID, is a part of the way into the index. */
const startsAtMark = engine === "postgres" ? /Index Cond: .*[<>]/ : / range /;
const invalid = { code: "data.page_mark_invalid", fields: [] };

test(`${engine}: RFC 27 rules 20 to 22: the pages of 1,000 tickets hold each one once, in the order of the list`, async (t) => {
  const own = await deskFor(t);
  await own.database.transaction(acme, (session) => fill(session, 1000));
  const orders = [[], ["-id"], ["weight"], ["-weight", "due"], ["due"], ["-due"], ["shelf", "-due"], ["-shelf", "id"]];
  const others = [["badge"], ["-badge", "weight"], ["priority", "-shelf"], ["-priority", "shelf", "-weight"]];
  for (const sort of [...orders, ...others]) {
    const question = { select: ["number"], sort };
    const whole: number[] = [];
    for (let offset = 0; offset < 1000; offset += 200) {
      whole.push(...numbersOf((await own.find(asker, { ...question, limit: 200, offset })).records));
    }
    assert.equal(new Set(whole).size, 1000, sort.join());
    assert.deepEqual((await pagesOf(own, { ...question, limit: 111 })).flat(), whole, sort.join());
  }
});

test(`${engine}: RFC 27 rule 21: what others change between two pages moves nothing else`, async (t) => {
  const own = await deskFor(t);
  await own.database.transaction(acme, (session) => fill(session, 1000));
  const change = (number: number, columns: object) =>
    own.database.transaction(acme, ({ build, run, workspaceId }) =>
      run(
        build.updateTable("ticket").set(columns).where("workspace_id", "=", workspaceId).where("id", "=", idOf(number)),
      ),
    );
  const [behind, before, added, seen] = [[] as number[], [] as number[], [] as number[], [] as number[]];
  const pages = await pagesOf(own, { sort: ["weight"], limit: 90 }, async ({ records }, index) => {
    seen.push(...numbersOf(records));
    if (index > 8) {
      return;
    }
    // The ticket of the mark goes to the end, and one that nobody has seen yet to the beginning.
    const [last = 0, unseen] = [numbersOf(records).at(-1), 1003 - index * 4];
    assert.ok(!seen.includes(unseen));
    await change(last, { weight: 50 });
    behind.push(last);
    await change(unseen, { weight: -1 });
    before.push(unseen);
    await change(unseen - 100, { shelf: 7 });
    await own.saveIn(acme, [[2000 + index, { number: 2000 + index, weight: 40 }]]);
    added.push(2000 + index);
  });
  const all = pages.flat();
  const times = (number: number) => all.filter((one) => one === number).length;
  assert.deepEqual([before.length, behind.length], [8, 8]);
  for (let number = 1; number <= 1000; number++) {
    assert.equal(times(number), behind.includes(number) ? 2 : before.includes(number) ? 0 : 1, String(number));
  }
  assert.deepEqual(
    added.map(times),
    added.map(() => 1),
  );
});

test(`${engine}: RFC 27 rules 19 and 20: a last page that is exactly full has no mark, and an offset can come first`, async (t) => {
  const own = await deskFor(t);
  await own.saveIn(acme, small({}, {}, {}, {}, {}, {}, {}));
  const { more, ...full } = await own.find(asker, { limit: 7 });
  assert.deepEqual([more, "next" in full], [false, false]);
  assert.deepEqual(await pagesOf(own, { limit: 3, offset: 1 }), [
    [2, 3, 4],
    [5, 6, 7],
  ]);
  assert.deepEqual(await pagesOf(own, { limit: 2, offset: 2, sort: ["shelf", "-number"] }), [[5, 4], [3, 2], [1]]);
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

test(`${engine}: RFC 27 rule 22: a page that the first half fills is one statement, and so is one behind it`, async (t) => {
  const own = await deskFor(t);
  await own.saveIn(acme, small({}, { shelf: 1 }, {}, { shelf: 2 }, {}, { shelf: 3 }, { shelf: 3 }));
  const ask = (question: object) =>
    counted(own.database, async (at, sent) => {
      const page = await own.find(asker, { limit: 2, ...question }, { at });
      return { numbers: numbersOf(page.records), next: page.next, statements: sent.length };
    });
  for (const [sort, wanted] of [
    [
      ["shelf"],
      [
        [[1, 3], 1],
        [[5, 2], 2],
        [[4, 6], 1],
        [[7], 1],
      ],
    ],
    [
      ["-shelf"],
      [
        [[7, 6], 1],
        [[4, 2], 2],
        // The mark is the last one with a shelf, so it is not behind the first half.
        [[5, 3], 2],
        [[1], 1],
      ],
    ],
  ] as const) {
    let after: string | undefined;
    for (const [numbers, statements] of wanted) {
      const page = await ask({ sort, ...(after === undefined ? {} : { after }) });
      assert.deepEqual([page.numbers, page.statements], [numbers, statements], sort.join());
      after = page.next;
    }
    assert.equal(after, undefined);
  }
});

test(`${engine}: RFC 27 rules 17 and 22: pages by the number of a customer, of whom one is hidden`, async (t) => {
  const some = readsOf("customer", ["number", "name"], (record) => record.name?.in(["shown", "also"]));
  const own = await deskFor(t, { agent: [readsOf("ticket", names), some] });
  await own.saveIn(
    acme,
    [
      [101, { number: 2, name: "shown" }],
      [102, { number: 3, name: "hidden" }],
      [103, { number: 1, name: "also" }],
    ],
    "customer",
  );
  await own.saveIn(
    acme,
    small(...Array.from({ length: 30 }, (_, index) => ({ customer_id: idOf(101 + (index % 3)) }))),
  );
  const of = (customer: number) => Array.from({ length: 10 }, (_, index) => index * 3 + customer);
  const wanted = [...of(2), ...of(3), ...of(1)];
  assert.deepEqual((await pagesOf(own, { sort: ["customer.number"], limit: 4 })).flat(), wanted);
  assert.deepEqual((await pagesOf(own, { sort: ["-customer.number"], limit: 4 })).flat(), wanted.toReversed());
});

test(`${engine}: RFC 27 rule 24: a mark is good for one person, workspace, question and order (S)`, async (t) => {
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

test(`${engine}: RFC 27 rule 25: without a key there is no mark, and none is good (S)`, async (t) => {
  const own = await deskFor(t);
  await own.saveIn(acme, small({}, {}, {}));
  const { next: after } = await own.find(asker, { limit: 1 });
  const page = await own.find(asker, { limit: 1 }, { markKeys: [] });
  assert.deepEqual([page.more, "next" in page], [true, false]);
  await assert.rejects(own.find(asker, { limit: 1, after }, { markKeys: [] }), invalid);
});

test(`${engine}: RFC 27 rule 12: after a right is lost, the next page has nothing of it, with a good mark (S)`, async (t) => {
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
});

test(`${engine}: RFC 27 rules 21 and 22: a later page among 100,000 tickets reads the index and sorts nothing`, async (t) => {
  const own = await deskFor(t);
  await own.database.transaction(acme, (session) => fill(session, 100_000));
  await own.renewStatistics("ticket");
  for (const name of ["id", "badge", "weight", "shelf", "due"]) {
    for (const sort of [[name], [`-${name}`]]) {
      const question = { select: ["number"], sort, limit: 20 };
      const { next: after } = await own.find(asker, { ...question, offset: 9000 });
      const plans = await counted(own.database, async (at, sent) => {
        await own.find(asker, { ...question, after }, { at });
        return Promise.all(sent.map((query) => own.planOf(acme, query)));
      });
      assert.equal(plans.length, 1, sort.join());
      assert.doesNotMatch(plans.join(), /Sort|Seq Scan|filesort| ALL /, sort.join());
      // It begins at the mark, and does not walk over all that came before.
      assert.match(plans.join(), startsAtMark, `${sort.join()}: ${plans.join()}`);
    }
  }
});
