// What a relation shows and what it brings along (RFC 27 rules 15 and 38).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Session } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { acme, agent, birch, desk, idOf, member, reads, readsOf, sendingBy } from "./support/desk.ts";

const unavailable = { unavailable: true };
const customers = ["name", "note", "parent", "keeper"];
/** Some read all customers, others only those that are called Blue. */
const roles = {
  all: [reads(["title", "customer"]), readsOf("customer", customers)],
  blue: [reads(["title", "customer"]), readsOf("customer", customers, (record) => record.name?.eq("Blue"))],
};
const [red, blue, gone, foreign] = [11, 12, 19, 21];
const ticket = (number: number, customer?: unknown) => ({ id: idOf(number), version: 1, customer });

/** Tickets of a red customer, a blue one, one that is gone, one of another workspace, and none. */
async function served(t: Parameters<typeof desk>[0], given: Parameters<typeof desk>[1] = roles) {
  const at = await desk(t, given, { foreignKeys: false });
  await at.saveIn(birch, [[foreign, { name: "Blue" }]], "customer");
  await at.saveIn(acme, [[red, { name: "Red", note: "late" }]], "customer");
  await at.saveIn(acme, [[blue, { name: "Blue", note: "kind" }]], "customer");
  const pointed = [red, blue, gone, foreign].map((id, index) => [index + 1, { customer_id: idOf(id) }] as const);
  await at.saveIn(acme, [...pointed, [5, { customer_id: null }]]);
  return at;
}

test(`${engine}: (S) rule 15: a hidden target, one that is gone and one of another workspace look the same`, async (t) => {
  const { find } = await served(t);
  const select = ["customer"];
  const shown = async (bearers: Parameters<typeof find>[0]) => (await find(bearers, { select })).records;
  assert.deepEqual(await shown([member("all")]), [
    ...[ticket(1, idOf(red)), ticket(2, idOf(blue)), ticket(3, unavailable), ticket(4, unavailable), ticket(5, null)],
  ]);
  const some = [
    ...[ticket(1, unavailable), ticket(2, idOf(blue)), ticket(3, unavailable), ticket(4, unavailable), ticket(5, null)],
  ];
  assert.deepEqual(await shown([member("blue")]), some);
  assert.deepEqual(await shown([agent(["all"], ["blue"])]), some);
  assert.deepEqual(await shown([agent(["blue"], ["all"])]), some);
});

test(`${engine}: (S) rule 38: what comes along holds the rights of its own collection`, async (t) => {
  const { find } = await served(t);
  const question = { select: ["title"], include: { customer: { select: ["name"] } } };
  const brought = async (bearers: Parameters<typeof find>[0]) =>
    (await find(bearers, question)).records.map(({ customer }) => customer);
  const named = (number: number, name: string) => ({ id: idOf(number), version: 1, name });
  const others = [unavailable, unavailable, null];
  assert.deepEqual(await brought([member("all")]), [named(red, "Red"), named(blue, "Blue"), ...others]);
  assert.deepEqual(await brought([member("blue")]), [unavailable, named(blue, "Blue"), ...others]);
  assert.deepEqual(await brought([agent(["all"], ["blue"])]), [unavailable, named(blue, "Blue"), ...others]);
});

test(`${engine}: (S) rules 14 and 15: without the right to the relation, its target is neither named nor read`, async (t) => {
  const { database, find, saveIn } = await desk(t, {
    some: [reads(["title"]), reads(["customer"], "red"), readsOf("customer", customers)],
  });
  const both = [red, blue].map((id) => [id, { name: "Any" }] as const);
  await saveIn(acme, both, "customer");
  await saveIn(acme, [
    [1, { team: "red", customer_id: idOf(red) }],
    [2, { team: "blue", customer_id: idOf(blue) }],
  ]);
  const withheld = { id: idOf(2), version: 1, restricted: ["customer"] };
  const { records } = await find([member("some")], { select: ["customer"] });
  assert.deepEqual(records, [ticket(1, idOf(red)), withheld]);
  const { lists, result } = await counted(database, (at) =>
    find([member("some")], { select: [], include: { customer: { select: [] } } }, { at }),
  );
  assert.deepEqual(result.records, [ticket(1, { id: idOf(red), version: 1 }), withheld]);
  assert.deepEqual(lists.at(-1), [idOf(red)]);
});

test(`${engine}: (S) rule 15: a collection that nobody who asks may read is unavailable, and not asked for`, async (t) => {
  const { database, find } = await served(t, { agent: [reads(["customer"])] });
  const { sent, result } = await counted(database, (at) =>
    find([member("agent")], { select: [], include: { customer: {} } }, { at }),
  );
  const records = [1, 2, 3, 4].map((number) => ticket(number, unavailable));
  assert.deepEqual([sent, result.records], [1, [...records, ticket(5, null)]]);
});

/** How many statements a question sends, and the IDs that each one names. `after` runs once the first has its answer. */
async function counted<T>(
  database: Pick<Awaited<ReturnType<typeof desk>>["database"], "read">,
  ask: (at: Session) => Promise<T>,
  after?: () => Promise<unknown>,
) {
  const lists: unknown[][] = [];
  const result = await database.read(acme, (session) => {
    const rows = async (...[query, shape]: Parameters<Session["rows"]>) => {
      const found = await session.rows(query, shape);
      const values = query.compile().parameters.filter((value) => value !== acme);
      lists.push(values.filter((value) => typeof value === "string"));
      if (lists.length === 1) {
        await after?.();
      }
      return found;
    };
    return ask(sendingBy(session, rows as Session["rows"]));
  });
  return { sent: lists.length, lists, result };
}
