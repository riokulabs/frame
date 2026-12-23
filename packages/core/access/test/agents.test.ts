// An agent has what its person has, and each agent before it, and never more (RFC 22 rules 27, 28 and 31).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, decide, type Principal } from "@unpublished/access";
import type { Item } from "@unpublished/conditions";
import { allow, defineRestriction, defineRole, type RuleRecord } from "@unpublished/contracts";
import { accessOf, ana, ben, ids, ticket } from "./support/desk.ts";
import { accessIn, type Given, readable, type World } from "./support/world.ts";

const person = (...roles: string[]) => ({ member: ids.ana, roles });
const agent = (actsFor: unknown, ...chain: string[][]): Principal =>
  ({ kind: "agent", chain: chain.map((roles) => ({ roles })), actsFor }) as Principal;
const grant = (right: string, rule: object) => allow(right, rule as never);
const titled =
  (value: string) =>
  ({ record }: { record: RuleRecord }) =>
    record.title.eq(value);

/** Whether this can be changed on a record. Nobody asks whether it can be read. */
const change = (
  { ruleOf }: Access,
  principals: readonly Principal[],
  before: Readonly<Record<string, Item>>,
  after: Readonly<Record<string, Item>>,
  ...names: string[]
) => {
  const outcome = decide({
    ...{ rule: ruleOf(principals, "ticket.update"), reading: "new record", record: ticket(before) },
    ...{ after: ticket(after), fields: names.map((name) => ({ owner: "app", id: `fld_${name}` })) },
  });
  return outcome.ok ? "yes" : outcome.code;
};

const orders = [
  ["a", "b", "c"],
  ["b", "c", "a"],
  ["c", "a", "b"],
  ["c", "b", "a"],
] as const;

test("RFC 22 rule 31: a chain of three has only what Ana and each agent of it have", () => {
  const rights = { a: "ticket.update", b: "ticket.delete", c: "ticket.close" };
  const all = [...Object.values(rights), "ticket.read"];
  const without = (left: string) => all.filter((right) => right !== left).map((right) => allow(right));
  const access = accessOf({
    ...{ ana: all.map((right) => allow(right)), a: without(rights.a), b: without(rights.b), c: without(rights.c) },
  });
  for (const order of orders) {
    const principal = agent(person("ana"), ...order.map((role) => [role]));
    const has = all.filter((right) => !access.ruleOf([principal], right).never);
    assert.deepEqual(has, ["ticket.read"]);
  }
  // Without one of them, its missing right is there again.
  assert.equal(access.ruleOf([agent(person("ana"), ["b"], ["c"])], rights.a).never, false);
});

test("RFC 22 rule 31: the same for fields, and for the records that fit", () => {
  const fields = ["title", "team", "lead", "billingNotes"];
  const without = (name: string) => [grant("ticket.update", { fields: fields.filter((one) => one !== name) })];
  const access = accessOf({
    ...{ ana: [grant("ticket.update", { fields })], a: without("title"), b: without("team"), c: without("lead") },
  });
  const byTitle = (value: string) => grant("ticket.read", { where: titled(value) });
  const byRecord = accessIn({
    "a.ts ana": defineRole("ana", { grants: [byTitle("one"), byTitle("two"), byTitle("three")] }),
    "a.ts a": defineRole("a", { grants: [byTitle("one"), byTitle("two")] }),
    "a.ts b": defineRole("b", { grants: [byTitle("two"), byTitle("three")] }),
    "a.ts c": defineRole("c", { grants: [byTitle("two"), byTitle("one")] }),
  });
  const world: World = { ticket: ["one", "two", "three"].map((title) => ({ id: title, title })) };
  for (const order of orders) {
    const principal = agent(person("ana"), ...order.map((role) => [role]));
    assert.deepEqual(
      fields.filter((name) => change(access, [principal], {}, {}, name) === "yes"),
      ["billingNotes"],
    );
    assert.deepEqual(readable(byRecord, [principal], world), ["two"]);
  }
});

test("RFC 22 rule 27: an agent that is not whole gets nothing, also with roles that allow everything", () => {
  const { ruleOf } = accessOf({ all: [allow("ticket.read")] });
  const all = ["all"];
  const never = (principal: unknown) => ruleOf([principal as Principal], "ticket.read").never;
  assert.equal(never(agent(person("all"), all)), false);
  assert.equal(never(agent(person("all"), all, all, all)), false);
  assert.equal(never(agent(ana("all"), all)), false);
  const hole = { kind: "agent", chain: new Array(1), actsFor: person("all") };
  const wrong: unknown[] = [
    agent(person("all"), all, all, all, all),
    agent(person("all")),
    agent(undefined, all),
    agent(null, all),
    agent({ roles: all }, all),
    agent({ member: "", roles: all }, all),
    agent({ member: "ana", roles: all }, all),
    agent({ member: null, roles: all }, all),
    agent(person(), all),
    agent({ member: ids.ana }, all),
    agent({ kind: "service", ...person("all") }, all),
    agent({ kind: "system", ...person("all") }, all),
    agent({ ...agent(person("all"), all), ...person("all") }, all),
    hole,
    { ...hole, chain: undefined },
    { ...hole, chain: "all" },
    { ...hole, chain: [{}] },
    { ...hole, chain: [{ roles: "all" }] },
  ];
  for (const principal of wrong) {
    assert.equal(never(principal), true, JSON.stringify(principal));
  }
});

test("RFC 22 rules 28 and 31: the grants of two sides are never joined", () => {
  const access = accessOf({
    records: [grant("ticket.update", { where: titled("a"), fields: ["team"] })],
    fields: [grant("ticket.update", { where: titled("b"), fields: ["title"] })],
    from: [grant("ticket.update", { where: titled("a"), check: titled("c") })],
    to: [grant("ticket.update", { where: titled("c"), check: titled("b") })],
    nothing: [],
  });
  const a = { title: "a" };
  for (const [first, second] of [
    ["records", "fields"],
    ["fields", "records"],
  ] as const) {
    assert.equal(change(access, [agent(person(first), [second])], a, a, "title"), "access.denied");
    // One role with both has a part that fits, and one that covers, and still not one that does both.
    assert.equal(change(access, [agent(person(first, second), [first, second])], a, a, "title"), "access.field_denied");
  }
  assert.equal(change(access, [agent(person("from"), ["to"])], a, { title: "b" }), "access.denied");
  assert.equal(change(access, [agent(person("to"), ["from"])], a, { title: "b" }), "access.denied");
  for (const principal of [agent(person("records"), ["nothing"]), agent(person("nothing"), ["records"])]) {
    assert.equal(access.ruleOf([principal], "ticket.update").never, true);
  }
});

test("RFC 22 rule 31: for an agent `principal.member` is its person, and a restriction is asked for each side", () => {
  const must = ({ record, principal }: Given) => record.confidential.eq(false).or(record.lead.eq(principal.member));
  const where = ({ record, principal }: Given) => record.lead.eq(principal.member);
  const access = accessIn({
    "a.ts all": defineRole("all", { grants: [allow("ticket.read")] }),
    "a.ts lead": defineRole("lead", { grants: [grant("ticket.read", { where })] }),
    "a.ts leadsOnly": defineRestriction("ticket.read", { must: must as never, message: "no" }),
  });
  const world: World = {
    ticket: [
      { id: "1", title: "secret of Ana", confidential: true, lead: ids.ana },
      { id: "2", title: "secret of Ben", confidential: true, lead: ids.ben },
      { id: "3", title: "open of Ben", confidential: false, lead: ids.ben },
    ],
  };
  const ofAna = agent(person("all"), ["all"], ["all"]);
  assert.deepEqual(readable(access, [ofAna], world), ["secret of Ana", "open of Ben"]);
  assert.equal(access.ruleOf([ofAna], "ticket.read").must.length, 3);
  assert.deepEqual(readable(access, [agent(person("all"), ["lead"])], world), ["secret of Ana"]);
  assert.deepEqual(readable(access, [agent(person("lead"), ["all"])], world), ["secret of Ana"]);
  // In a list, every side of both decides, each with the member of its own.
  const system: Principal = { kind: "system", roles: ["all"] };
  for (const list of [
    [ofAna, system],
    [system, ofAna],
    [ofAna, ben("all")],
    [ben("all"), ofAna],
  ]) {
    assert.deepEqual(readable(access, list, world), ["open of Ben"]);
  }
  assert.deepEqual(readable(access, [ofAna, ana("lead")], world), ["secret of Ana"]);
  assert.deepEqual(readable(access, [ofAna, ana()], world), []);
});
