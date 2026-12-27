// A list that code asks for without a limit: all of it, or an error. Whoever adds up its records must not get a wrong total.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type DataAccess, type FoundRecord, oneOf } from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { engine } from "../support/database.ts";
import { coding } from "./support/coding.ts";
import { acme, app, idOf, member, numbersOf, reads, readsOf, sendingBy, model as usual } from "./support/desk.ts";

const [ticket, customer] = usual.collections;
const link = ticket?.fields.find(({ name }) => name === "customer");
assert.ok(ticket && customer && link);
/** A customer has two lists: the tickets that are theirs, and those that they pay. Several customers can watch a ticket. */
const model: Model = {
  ...usual,
  collections: [
    {
      ...ticket,
      fields: [
        ...[...ticket.fields, { ...link, id: "fld_payer", name: "payer" }],
        { ...link, id: "fld_watchers", name: "watchers", many: true } as typeof link,
      ],
    },
    { ...customer, pointedAtBy: [...customer.pointedAtBy, { collection: app("col_ticket"), field: app("fld_payer") }] },
  ],
};
const roles = {
  all: [reads(["title", "team", "customer", "payer", "watchers"]), readsOf("customer", ["name", "parent"])],
  red: [reads(["title", "team"], "red"), readsOf("customer", ["name", "parent"])],
};
const all = [member("all")];
const upTo = (count: number, from = 1) => Array.from({ length: count }, (_, index) => from + index);

type Desk = Awaited<ReturnType<typeof coding>>;
/** Many at once: these tickets, each of the customer that `of` names. */
async function saveTickets(
  { database }: Desk,
  numbers: readonly number[],
  of: (number: number) => number,
  payer?: (number: number) => number,
) {
  const at = "2026-12-23 10:00:00";
  await database.transaction(acme, async ({ build, run, workspaceId }) => {
    const always = { workspace_id: workspaceId, version: 1, edit_version: 1, created_at: at, updated_at: at };
    const rows = numbers.map((number) => ({
      ...{ ...always, id: idOf(number), status: "st_open", title: "same", team: number % 2 === 0 ? "red" : "blue" },
      ...{ customer_id: idOf(of(number)), payer_id: payer === undefined ? null : idOf(payer(number)) },
    }));
    for (let from = 0; from < rows.length; from += 3000) {
      await run(build.insertInto("ticket").values(rows.slice(from, from + 3000)));
    }
  });
}
const listIn = (record: FoundRecord, name: string) => {
  const { records, more } = record[name] as { readonly records: readonly FoundRecord[]; readonly more: boolean };
  return { records, numbers: numbersOf(records), more };
};
/** How many rows each statement gave. */
function rowsRead() {
  const rows: number[] = [];
  const watched = (session: Session) =>
    sendingBy(session, (async (query, shape) => {
      const found = await session.rows(query, shape);
      rows.push(found.length);
      return found;
    }) as Session["rows"]);
  return { rows, watched };
}
const tooLarge = (place: string, limit = "10000 records, with all that come along") => ({
  ...{ code: "data.query_too_large", fields: [place] },
  message:
    `${place}: With this list, the answer would have more than ${limit}. ` +
    'Go through all of them with "each", let the database work it out with "sum" or "count", or give a "limit" for the first ones.',
});
const tickets = { "ticket.customer": { select: [] } } as const;

test(`${engine}: without a limit, code gets every record and every linked one, and from outside there are 25`, async (t) => {
  const desk = await coding(t, roles, model);
  await desk.saveIn(acme, [[20_002, { name: "Whole" }]], "customer");
  await saveTickets(desk, upTo(62), (number) => (number <= 60 ? 20_002 : 20_003));
  const { read } = desk;
  const inBoth = async (role: string, work: (data: DataAccess) => Promise<void>) => {
    await desk.asCode([member(role)], work);
    await work(read(acme, [member(role)], undefined) as DataAccess);
  };
  await inBoth("all", async (data) => {
    const found = await data("ticket").find({});
    assert.deepEqual([numbersOf(found.records), found.more, found.next], [upTo(62), false, undefined]);
    assert.deepEqual(numbersOf((await data("ticket").find({ offset: 60 })).records), [61, 62]);
    const page = await data("ticket").find({ limit: 60 });
    assert.deepEqual([page.records.length, page.more], [60, true]);

    const one = await data("customer").get(idOf(20_002), { include: { "ticket.customer": true } });
    assert.deepEqual(listIn(one as FoundRecord, "ticket.customer").numbers, upTo(60));
    // And below each of these, their customer with all tickets once more.
    const include = { "ticket.customer": { sort: ["-id"], include: { customer: { include: tickets } } } } as const;
    const whole = (await data("customer").findOne({ name: "Whole" }, { include })) ?? assert.fail();
    const { records, numbers, more } = listIn(whole as FoundRecord, "ticket.customer");
    assert.deepEqual([numbers, more], [upTo(60).reverse(), false]);
    for (const { customer } of records) {
      assert.deepEqual(listIn(customer as FoundRecord, "ticket.customer").numbers, upTo(60));
    }
  });
  // What is hidden is left out, and nothing says so.
  await inBoth("red", async (data) => {
    const { records, more } = await data("ticket").find({});
    assert.deepEqual([numbersOf(records), more], [upTo(31).map((number) => number * 2), false]);
  });

  const outside = await desk.find(all);
  assert.deepEqual([numbersOf(outside.records), outside.more], [upTo(25), true]);
  const where = { field: "id", op: "eq", value: idOf(20_002) };
  const brought = await desk.find(all, { from: "customer", where, include: tickets });
  const { numbers, more } = listIn(brought.records[0] ?? assert.fail(), "ticket.customer");
  assert.deepEqual([numbers, more], [upTo(25), true]);
});

test(`${engine}: an answer has 10,000 records at most, and with one more there is an error and no record`, async (t) => {
  const desk = await coding(t, roles, model);
  await desk.saveIn(
    acme,
    [20_001, 20_002].map((number) => [number, { name: "Much" }] as const),
    "customer",
  );
  await saveTickets(desk, upTo(9999), () => 20_001);
  const add = (number: number, customer: number) => saveTickets(desk, [number], () => customer);
  await desk.asCode(all, async (data) => {
    // The customer and their 9,999 tickets.
    const one = await data("customer").get(idOf(20_001), { include: tickets });
    assert.equal(listIn(one as FoundRecord, "ticket.customer").records.length, 9999);
    // Two customers with as many tickets are one too many together, and none of the lists is by itself.
    await assert.rejects(data("customer").find({ include: tickets }), tooLarge('include["ticket.customer"]'));
    await assert.rejects(data("ticket").find({ include: { customer: true } }), tooLarge("include.customer"));
  });
  await add(10_000, 20_002);
  await desk.asCode(all, async (data) => {
    assert.equal((await data("ticket").find({ select: [] })).records.length, 10_000);
  });
  await add(10_001, 20_001);
  await desk.asCode(all, async (data) => {
    await assert.rejects(data("ticket").find({ select: [] }), tooLarge("ticket"));
    const include = tickets;
    await assert.rejects(data("customer").get(idOf(20_001), { include }), tooLarge('include["ticket.customer"]'));
    await assert.rejects(
      data("customer").findOne({ name: "Much" }, { include }),
      tooLarge('include["ticket.customer"]'),
    );
    // Not even one of them fits, so `each` says it too.
    await assert.rejects(Array.fromAsync(data("customer").each({ include })), tooLarge('include["ticket.customer"]'));
  });
});

test(`${engine}: \`each\` takes fewer records at a time if they bring too many along`, async (t) => {
  const desk = await coding(t, roles, model);
  await desk.saveIn(
    acme,
    upTo(40, 20_001).map((number) => [number, { name: "Many" }] as const),
    "customer",
  );
  const owner = (number: number) => 20_001 + (number % 40);
  await saveTickets(desk, upTo(12_000), owner, owner);
  // Read are few: these tickets, their one customer and its 300 tickets. But in the answer, they stand with each of the first ones.
  const first = { where: { customer: idOf(20_001) }, select: [] };
  const [below, wide] = ["include.customer", 'include.customer.include["ticket.customer"]'];
  await desk.asCode(all, async (data) => {
    const again = (include: object) => ({ customer: { include: { "ticket.customer": include } } });
    await assert.rejects(data("ticket").find({ ...first, limit: 40, include: again({}) }), tooLarge(wide));
    const { records } = await data("ticket").find({ ...first, limit: 20, include: again({}) });
    assert.equal(records.length, 20);
    // Each of the 6,000 tickets below brings the customer once more.
    const deeper = again({ include: { customer: true } });
    await assert.rejects(data("ticket").find({ ...first, limit: 20, include: deeper }), tooLarge(`${wide}.${below}`));
  });
  const brought = await desk.asCode(all, async (data) => {
    const counts: [number, number][] = [];
    for await (const customer of data("customer").each({ include: tickets })) {
      counts.push([Number(customer.id.slice(-12)), listIn(customer, "ticket.customer").records.length]);
    }
    return counts;
  });
  assert.deepEqual(
    brought,
    upTo(40, 20_001).map((number) => [number, 300]),
  );
  // By its limit, the second list would give 40 times 201 rows. Only 1,960 records still fit, and each list has one more.
  const { rows, watched } = rowsRead();
  const page = { select: [], limit: 200 };
  const include = { "ticket.customer": page, "ticket.payer": page };
  const both = desk.asCode(all, (data) => data("customer").find({ include }), watched);
  await assert.rejects(both, tooLarge('include["ticket.payer"]'));
  assert.deepEqual(rows, [40, 40 * 201, 1960 + 40 + 1]);
});

test(`${engine}: a limit counts only for its own list, and what was found counts, not what could have been`, async (t) => {
  const desk = await coding(t, roles, model);
  await desk.saveIn(
    acme,
    upTo(500, 20_001).map((number) => [number, { name: "Some" }] as const),
    "customer",
  );
  await saveTickets(desk, upTo(1060), (number) => (number <= 1000 ? 20_001 + (number % 500) : 20_001));
  await desk.asCode(all, async (data) => {
    // By the limits alone, these are 500 and 500 times 25.
    const { records } = await data("customer").find({ include: { "ticket.customer": { limit: 25 } } });
    const sizes = records
      .map((record) => listIn(record, "ticket.customer"))
      .map((one) => [one.numbers.length, one.more]);
    assert.deepEqual(sizes, [[25, true], ...upTo(499).map(() => [2, false])]);
    // With one complete list, nothing is refused by the limits of the others.
    const mixed = { "ticket.customer": { limit: 100 }, "ticket.payer": {} };
    assert.equal((await data("customer").find({ limit: 200, include: mixed })).records.length, 200);
    const page = await data("customer").find({ limit: 10, include: tickets });
    assert.deepEqual([page.records.length, page.more], [10, true]);
    const [first = assert.fail()] = page.records;
    const { numbers, more } = listIn(first, "ticket.customer");
    assert.deepEqual([numbers.length, more], [62, false]);
    const rest = await data("customer").find({ after: page.next ?? assert.fail("There are more."), include: tickets });
    assert.deepEqual([numbersOf(rest.records), rest.more, rest.next], [upTo(490, 20_011), false, undefined]);
  });
});

test(`${engine}: (S) hidden records do not count, and no statement reads more than one above what still fits`, async (t) => {
  const desk = await coding(t, roles, model);
  const { database } = desk;
  await desk.saveIn(acme, [[20_001, { name: "Much" }]], "customer");
  // Every second one is hidden from whoever sees only the red ones: 10,000 are left, and then one more.
  await saveTickets(
    desk,
    upTo(20_000),
    () => 20_001,
    () => 20_001,
  );
  const { rows, watched } = rowsRead();
  const found = await desk.asCode([member("red")], (data) => data("ticket").find({ select: [] }), watched);
  assert.deepEqual([found.records.length, found.more, rows], [10_000, false, [10_000]]);
  await saveTickets(desk, [20_002], () => 20_001);
  await assert.rejects(
    desk.asCode([member("red")], (data) => data("ticket").find({ select: [] }), watched),
    tooLarge("ticket"),
  );
  for (const list of [{ select: [] }, { select: [], limit: 200 }]) {
    const include = { "ticket.customer": list, "ticket.payer": { select: [] } } as const;
    const ask = (data: DataAccess) => data("customer").find({ include });
    const place = "limit" in list ? "ticket.payer" : "ticket.customer";
    await assert.rejects(desk.asCode(all, ask, watched), tooLarge(`include["${place}"]`));
  }
  assert.equal(Math.max(...rows), 10_001);
  // Of two lists that are too many only together, the one that is read last is named, in the order of the question.
  await database.transaction(acme, ({ build, run }) =>
    run(build.deleteFrom("ticket").where("workspace_id", "=", acme).where("id", ">", idOf(6000))),
  );
  const [theirs, paid] = [{ "ticket.customer": { select: [] } }, { "ticket.payer": { select: [] } }];
  await desk.asCode(all, async (data) => {
    const both = (include: typeof theirs | typeof paid) => data("customer").find({ include });
    await assert.rejects(both({ ...theirs, ...paid }), tooLarge('include["ticket.payer"]'));
    await assert.rejects(both({ ...paid, ...theirs }), tooLarge('include["ticket.customer"]'));
  });
});

test(`${engine}: 10,000 records take their lists along, and one behind 5,000 others counts with each of them`, async (t) => {
  const desk = await coding(t, roles, model);
  await desk.database.transaction(acme, async ({ build, run, workspaceId }) => {
    const at = "2026-12-23 10:00:00";
    const always = { workspace_id: workspaceId, version: 1, edit_version: 1, created_at: at, updated_at: at };
    for (let from = 0; from < 10_000; from += 5000) {
      const numbers = upTo(5000, 20_001 + from);
      await run(
        build.insertInto("customer").values(numbers.map((number) => ({ ...always, id: idOf(number), name: "a" }))),
      );
    }
  });
  await desk.asCode(all, async (data) => {
    const { records } = await data("customer").find({ include: tickets });
    assert.deepEqual(
      [records.length, listIn(records.at(-1) ?? assert.fail(), "ticket.customer").numbers],
      [10_000, []],
    );
  });
  await saveTickets(desk, upTo(5000), () => 20_001);
  const include = { customer: { select: ["name"] } } as const;
  await desk.asCode(all, async (data) => {
    assert.equal((await data("ticket").find({ include })).records.length, 5000);
  });
  await saveTickets(desk, [5001], () => 20_001);
  await desk.asCode(all, async (data) => {
    await assert.rejects(data("ticket").find({ include }), tooLarge("include.customer"));
  });
});

test(`${engine}: \`each\` gives those before a record that is too large by itself, and passes over none`, async (t) => {
  const desk = await coding(t, roles, model);
  await desk.saveIn(
    acme,
    upTo(300, 20_001).map((number) => [number, { name: "Few" }] as const),
    "customer",
  );
  // Only four in the middle have many.
  await saveTickets(desk, upTo(12_000), (number) => 20_150 + (number % 4));
  const seen: number[] = [];
  const walk = () =>
    desk.asCode(all, async (data) => {
      for await (const { id } of data("customer").each({ include: tickets })) {
        seen.push(Number(id.slice(-12)));
      }
    });
  await walk();
  assert.deepEqual(seen.splice(0), upTo(300, 20_001));
  await saveTickets(desk, upTo(10_000, 12_001), () => 20_250);
  await assert.rejects(walk(), tooLarge('include["ticket.customer"]'));
  assert.deepEqual(seen, upTo(249, 20_001));
});

test(`${engine}: a record in several lists counts in each of them, and so does what it brings along`, async (t) => {
  const desk = await coding(t, roles, model);
  const watchers = upTo(71, 20_001);
  await desk.saveIn(
    acme,
    watchers.map((number) => [number, { name: "a", parent_id: idOf(20_100) }] as const),
    "customer",
  );
  await desk.saveIn(acme, [[20_100, { name: "b" }]], "customer");
  await saveTickets(desk, upTo(71), () => 20_001);
  const table = desk.options.tables.find(({ links }) => links?.id === "fld_watchers")?.name ?? assert.fail();
  await desk.database.transaction(acme, ({ build, run, workspaceId }) =>
    run(
      build
        .insertInto(table)
        .values(
          upTo(71).flatMap((record) =>
            watchers.map((target) => ({ workspace_id: workspaceId, record: idOf(record), target: idOf(target) })),
          ),
        ),
    ),
  );
  const include = { watchers: { limit: 70, include: { parent: true } } } as const;
  await desk.asCode(all, async (data) => {
    // 70 tickets, 70 times 70 watchers, and with each of these the same parent.
    const first = await data("ticket").find({ where: { id: oneOf(upTo(70).map(idOf)) }, include });
    assert.deepEqual([first.records.length, first.more], [70, false]);
    await assert.rejects(
      data("ticket").find({ include: { watchers: include.watchers } }),
      tooLarge("include.watchers.include.parent"),
    );
  });
});
