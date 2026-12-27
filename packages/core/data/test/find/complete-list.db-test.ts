// A list that code asks for without a limit: all of it, or an error. Whoever adds up its records must not get a wrong total.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DataAccess, FoundRecord } from "@unpublished/contracts";
import { engine } from "../support/database.ts";
import { coding } from "./support/coding.ts";
import { acme, idOf, member, numbersOf, reads, readsOf } from "./support/desk.ts";

const roles = {
  all: [reads(["title", "team", "customer"]), readsOf("customer", ["name", "parent"])],
  red: [reads(["title", "team"], "red"), readsOf("customer", ["name", "parent"])],
};
const all = [member("all")];
const upTo = (count: number, from = 1) => Array.from({ length: count }, (_, index) => from + index);

type Desk = Awaited<ReturnType<typeof coding>>;
/** Many at once: these tickets, each of the customer that `of` names. */
async function saveTickets({ database }: Desk, numbers: readonly number[], of: (number: number) => number) {
  const at = "2026-12-23 10:00:00";
  await database.transaction(acme, async ({ build, run, workspaceId }) => {
    const always = { workspace_id: workspaceId, version: 1, edit_version: 1, created_at: at, updated_at: at };
    const rows = numbers.map((number) => ({
      ...{ ...always, id: idOf(number), status: "st_open", title: "same", team: number % 2 === 0 ? "red" : "blue" },
      customer_id: idOf(of(number)),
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
const tooLarge = (place: string) => ({
  ...{ code: "data.query_too_large", fields: [place] },
  message:
    `${place}: Expected: at most 10000 records in one answer, with all that come along. This list has more. ` +
    'Go through all of them with "each", add them up with "sum", or give a "limit" for the first ones.',
});
const tickets = { "ticket.customer": { select: [] } } as const;

test(`${engine}: without a limit, code gets every record and every linked one, and from outside there are 25`, async (t) => {
  const desk = await coding(t, roles);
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
  const desk = await coding(t, roles);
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
  const desk = await coding(t, roles);
  await desk.saveIn(
    acme,
    upTo(40, 20_001).map((number) => [number, { name: "Many" }] as const),
    "customer",
  );
  await saveTickets(desk, upTo(12_000), (number) => 20_001 + (number % 40));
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
});
