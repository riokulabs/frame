// What a relation shows and what it brings along (RFC 27 rules 15 and 38).
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase, type Session } from "@unpublished/database";
import { engine } from "../support/database.ts";
import { acme, agent, birch, desk, idOf, member, reads, readsOf } from "./support/desk.ts";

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

test(`${engine}: rule 14: a field of the target that may not be read is named there, and the others come`, async (t) => {
  const { find } = await served(t, {
    agent: [
      ...[reads(["customer"]), readsOf("customer", ["name"])],
      readsOf("customer", ["note"], (record) => record.name?.eq("Blue")),
    ],
  });
  const include = { customer: { select: ["name", "note"] } };
  const { records } = await find([member("agent")], { select: [], include, limit: 2 });
  assert.deepEqual(records, [
    ticket(1, { id: idOf(red), version: 1, name: "Red", restricted: ["note"] }),
    ticket(2, { id: idOf(blue), version: 1, name: "Blue", note: "kind" }),
  ]);
});

test(`${engine}: (S) rule 15: a collection that nobody who asks may read is unavailable, and not asked for`, async (t) => {
  const { database, find } = await served(t, { agent: [reads(["customer"])] });
  const { sent, result } = await counted(database, (at) =>
    find([member("agent")], { select: [], include: { customer: {} } }, { at }),
  );
  const records = [1, 2, 3, 4].map((number) => ticket(number, unavailable));
  assert.deepEqual([sent, result.records], [1, [...records, ticket(5, null)]]);
});

test(`${engine}: rule 38: three levels are one statement each, and a target that comes twice is asked for once`, async (t) => {
  const { database, find, saveIn } = await desk(t, roles);
  await saveIn(acme, [[13, { name: "Top" }]], "customer");
  await saveIn(acme, [[12, { name: "Middle", parent_id: idOf(13) }]], "customer");
  await saveIn(acme, [[11, { name: "Low", parent_id: idOf(12) }]], "customer");
  await saveIn(acme, [
    [1, { customer_id: idOf(11) }],
    [2, { customer_id: idOf(11) }],
    [3, { customer_id: idOf(13) }],
  ]);
  const select = ["name"];
  const include = { customer: { select, include: { parent: { select, include: { parent: { select } } } } } };
  const { sent, lists, result } = await counted(database, (at) =>
    find([member("all")], { select: [], include }, { at }),
  );
  const top = { id: idOf(13), version: 1, name: "Top" };
  const middle = { id: idOf(12), version: 1, name: "Middle", parent: top };
  const low = { id: idOf(11), version: 1, name: "Low", parent: middle };
  assert.deepEqual(result, {
    records: [ticket(1, low), ticket(2, low), ticket(3, { ...top, parent: null })],
    more: false,
  });
  assert.equal(sent, 4);
  assert.deepEqual(lists, [[], [idOf(11), idOf(13)], [idOf(12)], [idOf(13)]]);
});

test(`${engine}: rules 15 and 38: two relations come along, and a member needs the right to members`, async (t) => {
  const { find, saveIn } = await desk(t, roles, { foreignKeys: false });
  await saveIn(acme, [[red, { name: "Red" }]], "customer");
  await saveIn(acme, [[blue, { name: "Blue", parent_id: idOf(red), keeper_id: idOf(40) }]], "customer");
  const parent = { id: idOf(red), version: 1, name: "Red" };
  const include = { keeper: {}, parent: { select: ["name"] } };
  const { records } = await find([member("all")], { from: "customer", select: ["name"], include });
  assert.deepEqual(records, [
    { ...parent, parent: null, keeper: null },
    { id: idOf(blue), version: 1, name: "Blue", parent, keeper: unavailable },
  ]);
});

test(`${engine}: rule 38: a target that is hidden between the two statements is unavailable`, async (t) => {
  const { database, find, saveIn, options } = await desk(t, roles);
  const elsewhere = await openDatabase(options);
  t.after(() => elsewhere.close(AbortSignal.timeout(2000)));
  await saveIn(acme, [[blue, { name: "Blue" }]], "customer");
  await saveIn(acme, [[1, { customer_id: idOf(blue) }]]);
  const rename = () =>
    elsewhere.transaction(acme, ({ build, run, workspaceId }) =>
      run(build.updateTable("customer").set({ name: "Red" }).where("workspace_id", "=", workspaceId)),
    );
  const { sent, result } = await counted(
    database,
    (at) => find([member("blue")], { select: [], include: { customer: {} } }, { at }),
    rename,
  );
  assert.deepEqual([sent, result.records], [2, [ticket(1, unavailable)]]);
});

test(`${engine}: rules 15 and 18: a sorted page brings its targets along, with empty values and without`, async (t) => {
  const { find, saveIn } = await desk(t, { all: [reads(["urgent", "customer"]), readsOf("customer", customers)] });
  await saveIn(acme, [[red, { name: "Red" }]], "customer");
  await saveIn(acme, [
    [1, { urgent: true, customer_id: idOf(red) }],
    [2, { urgent: null, customer_id: idOf(red) }],
    [3, { urgent: false, customer_id: null }],
  ]);
  const question = { select: [], include: { customer: { select: ["name"] } }, sort: ["urgent"] };
  const brought = { id: idOf(red), version: 1, name: "Red" };
  const { records } = await find([member("all")], question);
  assert.deepEqual(records, [ticket(2, brought), ticket(3, null), ticket(1, brought)]);
});

test(`${engine}: rule 6: several records for each one cannot come along yet, at no level`, async (t) => {
  const { find } = await desk(t, roles);
  const include = { customer: { include: { "ticket.customer": {} } } };
  await assert.rejects(find([member("all")], { include }), /yet: include\./u);
});

/** How many statements a question sends, and the IDs that each one names. `after` runs once the first has its answer. */
async function counted<T>(
  database: Awaited<ReturnType<typeof desk>>["database"],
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
    return ask({ ...session, rows } as Session);
  });
  return { sent: lists.length, lists, result };
}
