// What the code of an action finds, with its own rights (RFC 27 rules 46 to 50).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Principal } from "@unpublished/access";
import type { DataAccess, RecordValues } from "@unpublished/contracts";
import { makeRecordStore } from "@unpublished/data";
import { savesOf } from "../../src/save/save.ts";
import { begun, idOf as idIn, model as saved } from "../save/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";
import { accessFor, acme, ana, birch, desk, idOf, member, model, numbersOf, reads, readsOf } from "./support/desk.ts";

const is = (field: string, value: unknown) => ({ field, op: "eq", value });
const certain = { certain: true };
const denied = { code: "access.denied" };
const fields = ["title", "team", "secret", "customer"];
const system = (...roles: string[]): Principal => ({ kind: "system", roles });

/** `asCode` runs code with these bearers, each time in a transaction of its own. */
async function coding(t: TestContext, roles: Parameters<typeof desk>[1]) {
  const { database, tables, saveIn } = await desk(t, roles, { foreignKeys: false });
  const options = { model, tables, access: accessFor(roles), catalog: [] };
  const head = {
    ...{ id: idOf(900), now: "2026-12-23T10:00:00.000Z", newId: () => idOf(901), action: "ticket.look" },
    ...({ cause: "request", caller: "member:1" } as const),
  };
  const asCode = <T>(bearers: readonly Principal[], work: (data: DataAccess) => Promise<T>) =>
    database.transaction(acme, (session) => {
      const by = { kind: "member", member: ana } as const;
      return work(savesOf(options)(session, head).part({ name: "ticket.look", by }, bearers).data);
    });
  return { saveIn, asCode, read: makeRecordStore(database, options).read };
}

test(`${engine}: rule 48: an action finds what it has just made and changed`, async (t) => {
  const { database, tables } = await databaseFor(t, saved);
  await database.transaction(acme, async (session) => {
    const { data, create } = begun(session, tables);
    assert.equal(await data("ticket").exists({ title: "Printer" }), false);
    const { id } = await create({ title: "Printer" });
    const found = await data("ticket").findOne({ title: "Printer" });
    assert.deepEqual([found?.id, found?.version], [id, 1]);
    assert.deepEqual((await data("ticket").find({ select: ["title"] })).records, [
      { id, version: 1, title: "Printer" },
    ]);
    assert.equal(await data("ticket").exists({ title: "Printer" }), true);
    assert.equal(await data("ticket").findOne({ id: idIn(999) }), undefined);
  });
});

test(`${engine}: rules 47 and 50: none, one and two that have all the values`, async (t) => {
  const { saveIn, asCode } = await coding(t, { all: [reads(fields), readsOf("customer", ["name"])] });
  await saveIn(acme, [
    [3, { title: "a", team: "red" }],
    [2, { title: "a", team: "red" }],
    [1, { title: "a", team: "blue" }],
  ]);
  await saveIn(birch, [[4, { title: "elsewhere" }]]);
  await asCode([member("all")], async (data) => {
    const { findOne, exists } = data("ticket");
    const numberOf = async (values: RecordValues) => {
      const found = await findOne(values);
      assert.equal(await exists(values), found !== undefined);
      return found && numbersOf([found])[0];
    };
    assert.equal(await numberOf({ title: "a", team: "red" }), 2);
    assert.equal(await numberOf({ title: "a", team: "blue" }), 1);
    assert.equal(await numberOf({ title: "a", team: "green" }), undefined);
    assert.equal(await numberOf({ title: "elsewhere" }), undefined);
  });
});

test(`${engine}: rule 50: a field in \`restricted\` throws when it is read by name, also in a record that came along`, async (t) => {
  const { saveIn, asCode } = await coding(t, {
    some: [reads(["title", "customer"]), reads(["secret"], "red"), readsOf("customer", ["name"])],
  });
  await saveIn(acme, [[10, { name: "Kim", note: "s3cret" }]], "customer");
  await saveIn(acme, [
    [1, { title: "a", team: "red", secret: "own", customer_id: idOf(10) }],
    [2, { title: "b", team: "blue", secret: "s3cret", customer_id: idOf(10) }],
  ]);
  await asCode([member("some")], async (data) => {
    const { records } = await data("ticket").find({
      ...{ select: ["title", "secret"], include: { customer: { select: ["name", "note"] } } },
    });
    const [open, closed] = records;
    assert.equal(open?.["secret"], "own");
    assert.deepEqual(closed?.restricted, ["secret"]);
    const refused = (field: string) => ({ code: "access.field_denied", fields: [field] });
    assert.throws(() => closed?.["secret"], refused("secret"));
    // Both have the same customer.
    for (const record of records) {
      const customer = record["customer"] as { readonly name: string; readonly note: string };
      assert.equal(customer.name, "Kim");
      assert.throws(() => customer.note, refused("note"));
    }
    assert.ok(!JSON.stringify(records).includes("s3cret"));
    // A list that came along, from the other side.
    const [kim] = (await data("customer").find({ include: { "ticket.customer": { select: ["secret"] } } })).records;
    const list = kim?.["ticket.customer"] as { readonly records: readonly Readonly<Record<string, unknown>>[] };
    assert.equal(list.records[0]?.["secret"], "own");
    assert.throws(() => list.records[1]?.["secret"], refused("secret"));
    const one = await data("ticket").findOne({ title: "b" });
    assert.throws(() => one?.["secret"], refused("secret"));
  });
});

test(`${engine}: (S) S-050.1: a hidden record and none at all give the same refusal`, async (t) => {
  const { saveIn, asCode } = await coding(t, {
    red: [reads(fields, "red"), readsOf("customer", ["name"])],
    all: [reads(fields), readsOf("customer", ["name"])],
  });
  const ask = async () => {
    for (const bearers of [[member("red")], [system("all"), member("red")]]) {
      await assert.rejects(
        asCode(bearers, (data) => data("ticket").exists({ title: "hidden" })),
        denied,
      );
      await assert.rejects(
        asCode(bearers, (data) => data("ticket").find({ where: is("title", "hidden") }, certain)),
        denied,
      );
    }
  };
  await ask();
  await saveIn(acme, [[1, { title: "hidden", team: "blue" }]]);
  await ask();
  // Without `certain`, it is as good as none.
  assert.equal(await asCode([member("red")], (data) => data("ticket").findOne({ title: "hidden" })), undefined);
  const found = await asCode([system("all")], (data) => data("ticket").findOne({ title: "hidden" }, certain));
  assert.equal(found?.id, idOf(1));
});

test(`${engine}: rule 49: with \`certain\`, the link itself counts, and an empty field differs from every value`, async (t) => {
  const { saveIn, asCode } = await coding(t, { all: [reads(fields), readsOf("customer", ["name"])] });
  await saveIn(acme, [[10, { name: "Kim" }]], "customer");
  await saveIn(acme, [
    [1, { title: "of a customer who is gone", customer_id: idOf(11) }],
    [2, { title: "of Kim", customer_id: idOf(10) }],
    [3, {}],
  ]);
  await asCode([member("all")], async (data) => {
    const { find, findOne, exists } = data("ticket");
    const gone = { customer: idOf(11) };
    assert.equal(await findOne(gone), undefined);
    assert.equal((await findOne(gone, certain))?.id, idOf(1));
    assert.equal(await exists(gone), true);
    assert.equal(await exists({ customer: idOf(12) }), false);
    const numbers = async (where: object) => numbersOf((await find({ where }, certain)).records);
    assert.deepEqual(await numbers({ not: is("customer", idOf(10)) }), [1, 3]);
    assert.deepEqual(await numbers({ not: { field: "customer", op: "isEmpty" } }), [1, 2]);
    assert.deepEqual(await numbers({ not: is("title", "of Kim") }), [1, 3]);
    assert.equal((await find({ where: is("customer", idOf(11)), count: "exact" }, certain)).count?.count, 1);
  });
});

test(`${engine}: (S) rule 46: the code of a plugin finds with the role of the plugin, also before the transaction`, async (t) => {
  const { saveIn, asCode, read } = await coding(t, { ana: [reads(fields)], plugin: [reads(["title"], "red")] });
  await saveIn(acme, [
    [1, { title: "a", team: "red" }],
    [2, { title: "a", team: "blue" }],
  ]);
  const [person, plugin] = [[member("ana")], [system("plugin")]];
  const numbers = async (data: DataAccess | typeof before) => numbersOf((await data("ticket").find({})).records);
  const before = read(acme, plugin);
  assert.deepEqual(await asCode(person, numbers), [1, 2]);
  assert.deepEqual(await asCode(plugin, numbers), [1]);
  assert.deepEqual(await numbers(before), [1]);
  assert.deepEqual(await numbers(read(birch, plugin)), []);
  assert.equal((await before("ticket").findOne({ title: "a" }))?.id, idOf(1));
  await assert.rejects(before("ticket").exists({ title: "a" }), denied);
  assert.equal(await read(acme, person)("ticket").exists({ team: "blue" }), true);
});
