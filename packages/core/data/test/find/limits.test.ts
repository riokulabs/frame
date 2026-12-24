import assert from "node:assert/strict";
import { test } from "node:test";
import { coreMember, type Model } from "@unpublished/schema";
import { readQuestion } from "../../src/find/read-question.ts";
import { model, pointing, ref } from "./support/helpdesk.ts";

const refusalOf = (question: object, of: Model = model) => {
  const outcome = readQuestion(of, question);
  return outcome.ok ? "none" : [outcome.code, ...outcome.faults.map(({ field, limit }) => [field, limit?.found])];
};
const tooMany = (found: number) => ["data.query_too_large", ["include", found]];

test("RFC 27 rule 40: an answer has 10,000 records at most, and all that comes along counts", () => {
  const messages = (limit: number, more: object = {}) => ({ "message.ticket": { limit, ...more } });
  // 200 and 200 times 49. Then 73 and 73 times 136.
  assert.equal(refusalOf({ from: "ticket", limit: 200, include: messages(49) }), "none");
  assert.deepEqual(refusalOf({ from: "ticket", limit: 73, include: messages(136) }), tooMany(10_001));
  // Each of 100 tickets has a customer, and each of these has 99 tickets: 100, 100 and 9,900.
  const customer = (limit: number) => ({ customer: { include: { "ticket.customer": { limit } } } });
  assert.equal(refusalOf({ from: "ticket", limit: 100, include: customer(98) }), "none");
  assert.deepEqual(refusalOf({ from: "ticket", limit: 100, include: customer(99) }), tooMany(10_100));
  // Without a limit it is 25, for each of 25: 25, 625 and 15,625.
  const all = { from: "customer", include: { "ticket.customer": { include: { "message.ticket": {} } } } };
  assert.deepEqual(refusalOf(all), tooMany(16_275));
});

test("RFC 27 rule 40: a limit that is refused itself counts as the highest one", () => {
  const include = { customer: {} };
  assert.deepEqual(refusalOf({ from: "ticket", limit: 1_000_000, include }), [
    "data.query_too_large",
    ["limit", 1_000_000],
  ]);
});

test("(S) RFC 27 rule 40: relations to one record count too, so a wide question of 0.6 MB is refused", () => {
  const [ticket, customer] = model.collections;
  assert.ok(ticket && customer);
  const names = Array.from({ length: 20 }, (_, index) => `parent${index}`);
  const link = customer.fields.find(({ name }) => name === "parent");
  assert.ok(link);
  const fields = [...customer.fields, ...names.map((name) => ({ ...link, ...ref(`fld_${name}`), name }))];
  const wide: Model = { ...model, collections: [ticket, { ...customer, fields }, ...model.collections.slice(2)] };
  const select = ["name", "number", "notes", "parent", "parent1", "parent2"];
  let question: object = { select };
  for (let level = 0; level < 3; level += 1) {
    question = { select, include: Object.fromEntries(names.map((name) => [name, question])) };
  }
  const asked = { from: "customer", limit: 2, ...question };
  assert.ok(JSON.stringify(asked).length > 600_000);
  // For each of the two: itself, 20, 400 and 8,000.
  assert.deepEqual(refusalOf(asked, wide), tooMany(16_842));
});

/** With the length that a text needs before it can be compared. */
const [ticket, customer, ...others] = model.collections.map((one) => ({
  ...one,
  fields: one.fields.map((field) => (field.type === "string" ? { ...field, max: 200 } : field)),
}));
assert.ok(ticket && customer);
/** `atime` and `astring` come first in an index of a ticket, and `adate` second. `aeach` is unique. */
const searched: Model = {
  ...model,
  collections: [
    {
      ...ticket,
      title: ref("fld_aname"),
      fields: [
        ...ticket.fields,
        ...["aname", "aeach"].map((name) => ({
          ...{ ...ref(`fld_${name}`), name, type: "string" as const, max: 200, required: false },
          unique: name === "aeach",
        })),
      ],
      indexes: [
        [{ field: ref("fld_atime") }, { field: ref("fld_adate") }],
        [{ field: ref("fld_astring") }],
        [{ system: "createdAt" }],
      ],
    },
    customer,
    ...others,
  ],
};
const anId = "019b0000-0000-7000-8000-000000000001";
const compared = (field: string, op: string, value: unknown) => ({ field, op, value });
const contains = compared("body", "contains", "s3cret");
const searching = (where: object, more: object = {}) => refusalOf({ from: "ticket", where, ...more }, searched);
const alone = ["data.query_too_large", ["where", 1]];

test('RFC 27 rule 41 and RFC 28 rule 25: "contains" needs a comparison beside it that narrows by an index', () => {
  const narrow = [
    compared("atime", "eq", "10:00:00"),
    compared("atime", "in", ["10:00:00"]),
    ...["lt", "lte", "gt", "gte"].map((op) => compared("atime", op, "10:00:00")),
    ...["startsWith", "ieq", "istartsWith"].map((op) => compared("astring", op, "a")),
    compared("createdAt", "gt", "2026-12-23T10:00:00.000Z"),
    compared("aname", "ieq", "a"),
    compared("aeach", "eq", "a"),
    ...[compared("id", "eq", anId), compared("id", "in", [anId]), compared("customer", "eq", anId)],
  ];
  for (const op of ["contains", "icontains"]) {
    const part = compared("astring", op, "s3cret");
    assert.deepEqual(searching(part), alone);
    for (const one of narrow) {
      assert.equal(searching({ and: [part, { and: [one] }] }), "none", JSON.stringify(one));
    }
  }
  const wide = [
    ...[compared("adate", "eq", "2026-12-23"), compared("aboolean", "eq", true)],
    ...[compared("atime", "isEmpty", undefined), compared("aname", "eq", "a"), compared("aeach", "ieq", "a")],
    ...[{ relation: "customer", some: compared("id", "eq", anId) }],
  ].map((one) => JSON.parse(JSON.stringify(one)));
  const [first] = narrow;
  for (const one of [...wide, { or: [first, first] }, { not: first }]) {
    assert.deepEqual(searching({ and: [contains, one] }), alone, JSON.stringify(one));
  }
  assert.deepEqual(searching({ or: [first, contains] }), alone);
  assert.deepEqual(searching({ not: { and: [first, contains] } }), alone);
  assert.equal(searching({ and: [first, { or: [contains, { not: contains }] }] }), "none");
});

test("RFC 27 rule 41: inside a relation it counts too, but not in what comes along, nor for the members", () => {
  const named = compared("name", "contains", "s3cret");
  assert.deepEqual(searching({ relation: "customer", some: named }), alone);
  assert.deepEqual(searching({ relation: "ticket.customer", none: contains }, { from: "customer" }), alone);
  const include = { "ticket.customer": { where: contains, limit: 2 } };
  assert.equal(refusalOf({ from: "customer", include }, searched), "none");
  for (const op of ["contains", "icontains"]) {
    assert.equal(refusalOf({ from: "core.member", where: compared("name", op, "mul") }), "none");
  }
  // Only the members are few, and not what points to them.
  const keeper = { ...ref("fld_keeper"), name: "keeper", type: "relation" as const, required: false, unique: false };
  const kept = {
    ...customer,
    fields: [
      ...customer.fields,
      { ...keeper, target: coreMember, global: false as const, onDelete: "unlink" as const },
    ],
  };
  const pointedAtBy = [pointing("customer", "keeper")];
  const withKeeper: Model = {
    ...searched,
    collections: [ticket, kept, ...others],
    core: [{ ...coreMember, pointedAtBy }],
  };
  const ofMembers = (some: object) =>
    refusalOf({ from: "core.member", where: { relation: "customer.keeper", some } }, withKeeper);
  assert.deepEqual(ofMembers(named), alone);
  assert.deepEqual(ofMembers({ relation: "keeper", some: named }), alone);
  assert.equal(ofMembers(compared("name", "eq", "a")), "none");
  // A collection of the app does not become one of the framework by its name or its ID.
  const own = { ...customer, id: "col_member", name: "member" };
  const other: Model = { ...searched, collections: [...searched.collections, own] };
  assert.deepEqual(refusalOf({ from: "member", where: named }, other), alone);
});

test("RFC 27 rules 41 and 45: a wrong form comes first, and no value is shown", () => {
  assert.deepEqual(searching(contains, { select: ["nothing"] })[0], "input.invalid");
  const outcome = readQuestion(searched, { from: "ticket", where: contains });
  assert.match(JSON.stringify(outcome), /narrows the list/);
  assert.doesNotMatch(JSON.stringify(outcome), /s3cret/);
});
