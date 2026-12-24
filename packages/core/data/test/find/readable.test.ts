// A field counts in a filter, an order, a group or a total only if every bearer may read it on every record.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, makeAccess, type Principal } from "@unpublished/access";
import { allow, defineRole, type RuleFunction } from "@unpublished/contracts";
import { readQuestion } from "../../src/find/read-question.ts";
import { type FieldUse, unreadableIn, unreadableOf } from "../../src/find/readable.ts";
import { model, ref } from "./support/helpdesk.ts";

const isHigh: RuleFunction = ({ record }) => record["aboolean"].eq(true);
const role = (name: string, ...grants: Parameters<typeof defineRole>[1]["grants"]) => defineRole(name, { grants });
const reads = (collection: string, ...fields: string[]) => allow(`${collection}.read`, { fields });
const customers = reads("customer", "name", "number", "parent");
const roles = [
  role("agent", reads("ticket", "aboolean", "customer", "cost"), customers, reads("message", "ticket", "sent")),
  // On some records only.
  role("some", allow("ticket.read", { where: isHigh, fields: ["adate"] }), reads("ticket", "aboolean")),
  // Beside a grant with a condition, which does not cover `customer`.
  role("wide", reads("ticket", "customer"), allow("ticket.read", { where: isHigh, fields: ["adate"] }), customers),
  role("no-link", reads("ticket", "aboolean"), customers, reads("message", "sent")),
  role("no-number", reads("ticket", "customer"), reads("customer", "name", "parent")),
  role("no-parent", reads("ticket", "customer"), reads("customer", "name", "number")),
  role("tickets", reads("ticket", "customer")),
];
const outcome = makeAccess({
  ...{ model, catalog: [], plugins: [], holdsSecret: () => false, shown: () => ({ and: [] }) },
  own: roles.map((value) => ({ file: "access/a.ts", name: value.name, value })),
});
assert.ok(outcome.ok, JSON.stringify(outcome));
const access: Pick<Access, "everywhere"> = outcome.access;
const ana = "0197f0c2-0000-7000-8000-0000000000a1";
const member = (...names: string[]): Principal => ({ kind: "member", member: ana, roles: names });

/** The names of all fields that keep this question from being answered. */
function refused(principals: readonly Principal[], rest: object, from = "ticket"): string[] {
  const read = readQuestion(model, { from, ...rest });
  assert.ok(read.ok, JSON.stringify(read));
  return unreadableOf({ model, access, principals }, read.question).map(({ place, name }) => `${place}: ${name}`);
}
const is = (field: string) => ({ field, op: "isEmpty" });
const over = (relation: string, some: object) => ({ relation, some });
const number = over("customer", is("number"));

test("S-025.2 a field that is readable on some records only, or on none, is refused in a filter and an order", () => {
  for (const name of ["adate", "atime"]) {
    assert.deepEqual(refused([member("some")], { where: is(name) }), [`where: ${name}`]);
    assert.deepEqual(refused([member("some")], { sort: [`-${name}`] }), [`sort: ${name}`]);
  }
  assert.deepEqual(refused([member("some")], { where: is("aboolean"), sort: ["aboolean"] }), []);
  // Another grant covers it without a condition, and the two together are not too strict.
  assert.deepEqual(refused([member("some", "wide")], { where: number, sort: ["customer.number"] }), []);
});

test("RFC 27 rule 13: a field in select is left out of a record later, and does not refuse the question", () => {
  assert.deepEqual(refused([member("some")], { select: ["adate", "atime"] }), []);
});

test("RFC 27 rule 13: it is refused wherever in a condition it stands", () => {
  const wrong = is("adate");
  const cases = [
    ...[{ not: wrong }, { or: [is("aboolean"), wrong] }, { and: [{ not: { or: [wrong] } }] }],
    ...[{ field: "adate", op: "in", value: ["2026-01-01"] }],
  ];
  for (const where of cases) {
    assert.deepEqual(refused([member("some")], { where }), ["where: adate"], JSON.stringify(where));
  }
});

test("RFC 27 rule 13: each relation on the way has to be readable too", () => {
  const cases: [role: string, isAllowed: boolean][] = [
    ["agent", true],
    ["no-link", false],
    ["no-number", false],
    ["tickets", false],
  ];
  for (const [name, isAllowed] of cases) {
    const [where, sort] = isAllowed ? [[], []] : [["where: customer.number"], ["sort: customer.number"]];
    assert.deepEqual(refused([member(name)], { where: number }), where, name);
    assert.deepEqual(refused([member(name)], { sort: ["customer.number"] }), sort, name);
  }
  // In the middle of a longer way.
  const long = { where: over("customer", over("parent", is("name"))) };
  assert.deepEqual(refused([member("agent")], long), []);
  assert.deepEqual(refused([member("no-parent")], long), ["where: customer.parent.name"]);
  for (const kind of ["some", "every", "none"]) {
    const where = { relation: "message.ticket", [kind]: { and: [] } };
    assert.deepEqual(refused([member("no-link")], { where }), ["where: message.ticket"], kind);
  }
});

test("RFC 27 rule 13: from the other side, the relation is a field of the records that point here", () => {
  const where = over("message.ticket", is("sent"));
  assert.deepEqual(refused([member("agent")], { where }), []);
  assert.deepEqual(refused([member("no-link")], { where }), ["where: message.ticket.sent"]);
});

test("RFC 27 rule 13: the same inside include, and every field is named once, in the order of the question", () => {
  const include = { "message.ticket": { where: is("sent"), sort: ["-sent"] } };
  assert.deepEqual(refused([member("agent")], { include }), []);
  const where = { and: [is("atime"), is("adate"), { not: is("atime") }] };
  assert.deepEqual(refused([member("some")], { where, sort: ["adate"], include }), [
    ...["where: atime", "where: adate", "sort: adate"],
    "include: message.ticket",
    ...["include.message.ticket.where: sent", "include.message.ticket.sort: sent"],
  ]);
});

test("RFC 27 rule 15: include from the other side needs the relation field of those records, on every level", () => {
  const include = { "message.ticket": {} };
  assert.deepEqual(refused([member("agent")], { include }), []);
  assert.deepEqual(refused([member("no-link")], { include }), ["include: message.ticket"]);
  const deep = { customer: { include: { "ticket.customer": { limit: 5, include } } } };
  assert.deepEqual(refused([member("agent")], { include: deep }), []);
  assert.deepEqual(refused([member("no-link")], { include: deep }), [
    "include.customer.include: ticket.customer",
    "include.customer.include.ticket.customer.include: message.ticket",
  ]);
  // Its own relation is hidden in the record in place of that.
  assert.deepEqual(refused([member("no-link")], { include: { customer: {} } }), []);
});

test("RFC 27 rule 13: every bearer has to read it, so the person alone or the agent alone is not enough", () => {
  const agentOf = (roles: string[], person: string[]): Principal => ({
    ...{ kind: "agent", chain: [{ roles }] },
    actsFor: { member: ana, roles: person },
  });
  const where = is("aboolean");
  assert.deepEqual(refused([agentOf(["agent"], ["agent"])], { where }), []);
  for (const principals of [
    [agentOf(["wide"], ["agent"])],
    [agentOf(["agent"], ["wide"])],
    [member("agent"), member("wide")],
    [],
    [member("nobody")],
  ]) {
    assert.deepEqual(refused(principals, { where }), ["where: aboolean"], JSON.stringify(principals));
  }
});

test("RFC 22 rule 9: a system field can be used with any grant to read, and without one not at all", () => {
  const question = { where: { and: [is("id"), is("version")] }, sort: ["createdAt"] };
  assert.deepEqual(refused([member("some")], question), []);
  for (const principals of [[], [member("nobody")]]) {
    assert.deepEqual(refused(principals, question), ["where: id", "where: version", "sort: createdAt"]);
  }
});

test("RFC 21 rule 36: the currency of an amount needs the amount", () => {
  const where = { field: "cost.currency", op: "eq", value: "EUR" };
  assert.deepEqual(refused([member("agent")], { where }), []);
  assert.deepEqual(refused([member("some")], { where }), ["where: cost.currency"]);
});

test("RFC 27 rule 13: a group and a total are asked in the same way as an order", () => {
  const uses: FieldUse[] = [
    { name: "adate", field: ref("fld_adate") },
    { name: "cost.currency", field: { currencyOf: ref("fld_cost") } },
    {
      ...{ name: "customer.number", field: ref("fld_number") },
      over: { relation: ref("fld_customer"), collection: ref("col_customer") },
    },
  ];
  const named = (name: string) => unreadableIn({ model, access, principals: [member(name)] }, ref("col_ticket"), uses);
  assert.deepEqual(named("agent"), ["adate"]);
  assert.deepEqual(named("wide"), ["adate", "cost.currency"]);
  assert.deepEqual(named("no-link"), ["adate", "cost.currency", "customer.number"]);
});
