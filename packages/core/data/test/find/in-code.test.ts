// What `ctx.data` refuses before anything reaches a server (RFC 27 rules 46, 47, 49 and 50).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import type { RecordValues } from "@unpublished/contracts";
import { idOf, member, system, withoutServer } from "../save/support/desk.ts";

const dataFor = (...bearers: Principal[]) => withoutServer({ bearers }).data;
const all = dataFor(member("writer"));
const says = (message: string) => (error: unknown) =>
  error instanceof TypeError && error.message.startsWith(message) ? true : assert.fail(String(error));
const is = (field: string, value: unknown) => ({ field, op: "eq", value });
const denied = { code: "access.denied" };
const certain = { certain: true };

test("rule 46: a key that is there with `undefined`, at any depth, is named with its place", async () => {
  const cases = [
    [{ where: undefined }, "where is undefined"],
    [{ limit: undefined }, "limit is undefined"],
    [{ from: undefined }, "from is undefined"],
    [{ where: is("title", undefined) }, "where.value is undefined"],
    [{ where: { and: [is("title", "a"), { not: is("team", undefined) }] } }, "where.and[1].not.value is undefined"],
    [{ where: { field: "title", op: "in", value: ["a", undefined] } }, "where.value[1] is undefined"],
    [{ where: { relation: "customer", some: undefined } }, "where.some is undefined"],
    [{ include: { customer: { select: undefined } } }, "include.customer.select is undefined"],
  ] as const;
  for (const [question, message] of cases) {
    await assert.rejects(all("ticket").find(question as object), says(message), message);
  }
  // One that holds itself is refused by the limits, and does not hang.
  const endless: { not?: unknown } = {};
  endless.not = endless;
  await assert.rejects(all("ticket").find({ where: endless }), { code: "data.query_too_large" });
});

test("(S) rule 46: `from` is refused, and what is no question finds nothing", async () => {
  for (const from of ["customer", "ticket"]) {
    await assert.rejects(all("ticket").find({ from } as object), says("from: leave it out."));
  }
  for (const question of [undefined, null, "ticket", [], new Map()]) {
    await assert.rejects(
      all("ticket").find(question as unknown as object),
      says("Expected: an object with what to find"),
    );
  }
  await assert.rejects(all("ticket").find({ after: "mark" }), /cannot do this yet: "after"/);
});

test("rules 47 and 50: `findOne` and `exists` need a value for each field, and at least one", async () => {
  const { findOne, exists } = all("ticket");
  const cases = [
    [{}, "Expected: an object with a value for at least one field."],
    [undefined, "Expected: an object with a value for at least one field."],
    [null, "Expected: an object with a value for at least one field."],
    [[], "Expected: an object with a value for at least one field."],
    [{ secret: undefined }, "secret is undefined."],
    [{ title: "a", secret: undefined }, "secret is undefined."],
    [{ title: "a", secret: null }, "secret: null is no value"],
  ] as const;
  for (const [values, message] of cases) {
    await assert.rejects(findOne(values as RecordValues), says(message), message);
    await assert.rejects(exists(values as RecordValues), says(message), message);
  }
});

test("rule 49: a wrong second argument is refused, because it would give a wrong none", async () => {
  for (const options of [{ certian: true }, { certain: "yes" }, { certain: undefined }, true, null]) {
    await assert.rejects(all("ticket").find({}, options as object), TypeError, JSON.stringify(options));
    await assert.rejects(all("ticket").findOne({ title: "a" }, options as object), TypeError);
  }
});

test("(S) rules 49 and 50: who may not read everything is refused before anybody looks, whatever is hidden", async () => {
  const title = { title: "a" };
  const customer = { customer: idOf(1) };
  const cases = [
    ["a grant with a condition", [member("reader-of-support")], "ticket", title],
    ["only one of two bearers", [member("reader"), member("reader-of-support")], "ticket", title],
    ["the other one of two", [member("reader-of-support"), system("reader")], "ticket", title],
    ["a field that may not be read", [member("without-secret")], "ticket", { secret: "a" }],
    ["every ticket, but no customer", [member("reader")], "ticket", customer],
    ["a restriction that hides nothing now", [member("note-reader")], "note", { label: "new" }],
    ["no grant at all", [member("tasker")], "ticket", title],
  ] as const;
  for (const [name, bearers, collection, values] of cases) {
    const { find, findOne, exists } = dataFor(...bearers)(collection);
    const [[field, value] = ["", ""]] = Object.entries(values);
    await assert.rejects(exists(values), denied, name);
    await assert.rejects(findOne(values, certain), denied, name);
    await assert.rejects(find({ where: { not: is(field, value) } }, certain), denied, name);
  }
});

test("(S) rule 49: each collection that a question brings along or sorts by counts too", async () => {
  // Every task, but only the customers in the north.
  const { find } = dataFor(member("task-editor-in-north"))("task");
  await assert.rejects(find({ include: { customer: {} } }, certain), denied);
  await assert.rejects(find({ sort: ["customer.name"] }, certain), denied);
});

test("rule 49: with `certain`, a condition through a relation is a mistake of the code", async () => {
  const { find } = dataFor(member("task-editor"))("task");
  const through = { relation: "customer", some: is("name", "Kim") };
  for (const where of [through, { not: through }, { or: [is("title", "a"), through] }]) {
    await assert.rejects(find({ where }, certain), says('where: with "certain"'));
  }
});
