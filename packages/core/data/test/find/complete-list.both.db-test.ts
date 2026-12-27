// A list that code asks for without a limit: all of it, or an error. Whoever adds up its records must not get a wrong total.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DataAccess, FoundRecord } from "@unpublished/contracts";
import type { Model } from "@unpublished/schema";
import { engine } from "../support/database.ts";
import { coding } from "./support/coding.ts";
import { acme, app, idOf, member, numbersOf, reads, readsOf, model as usual } from "./support/desk.ts";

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
