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
    {
      ...customer,
      pointedAtBy: [
        ...customer.pointedAtBy,
        { collection: app("col_ticket"), field: app("fld_payer"), inverse: "paid" },
      ],
    },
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
interface SomeOf {
  readonly records: readonly FoundRecord[];
  readonly more: boolean;
}
const allIn = (record: FoundRecord, name: string) => record[name] as readonly FoundRecord[];
const tickets = { tickets: { select: [] } } as const;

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
    assert.deepEqual(numbersOf(await data("ticket").find({})), upTo(62));
    const sizes = [60, 62].map(async (limit) => {
      const page = await data("ticket").page({ limit });
      return [page.records.length, page.more, page.next !== undefined];
    });
    assert.deepEqual(await Promise.all(sizes), [
      [60, true, true],
      [62, false, false],
    ]);

    const one = await data("customer").get(idOf(20_002), { include: { tickets: true } });
    assert.deepEqual(numbersOf(allIn(one as FoundRecord, "tickets")), upTo(60));
    // With a limit, it says whether there are more. One without a limit beside it, further in, has all of them.
    for (const [limit, more] of [
      [59, true],
      [60, false],
    ] as const) {
      const some = await data("customer").get(idOf(20_002), {
        include: { tickets: { limit, include: { customer: { include: tickets } } } },
      });
      const page = (some as FoundRecord)["tickets"] as SomeOf;
      assert.deepEqual([numbersOf(page.records), page.more], [upTo(limit), more]);
      assert.deepEqual(numbersOf(allIn(page.records[0]?.["customer"] as FoundRecord, "tickets")), upTo(60));
    }
    // And below each of these, their customer with all tickets once more.
    const include = { tickets: { sort: ["-id"], include: { customer: { include: tickets } } } } as const;
    const whole = (await data("customer").findOne({ name: "Whole" }, { include })) ?? assert.fail();
    const brought = allIn(whole as FoundRecord, "tickets");
    assert.deepEqual(numbersOf(brought), upTo(60).reverse());
    for (const { customer } of brought) {
      assert.deepEqual(numbersOf(allIn(customer as FoundRecord, "tickets")), upTo(60));
    }
  });
  // What is hidden is left out, and nothing says so.
  await inBoth("red", async (data) => {
    const even = upTo(31).map((number) => number * 2);
    assert.deepEqual(numbersOf(await data("ticket").find({})), even);
  });

  const outside = await desk.find(all);
  assert.deepEqual([numbersOf(outside.records), outside.more], [upTo(25), true]);
  const where = { field: "id", op: "eq", value: idOf(20_002) };
  const brought = await desk.find(all, { from: "customer", where, include: tickets });
  const { records, more } = (brought.records[0] ?? assert.fail())["tickets"] as SomeOf;
  assert.deepEqual([numbersOf(records), more], [upTo(25), true]);
});
