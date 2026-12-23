// The one rule that a right gives to whoever asks (RFC 22 rules 27 to 29 and 31).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, decide, type Principal, type Rule } from "@unpublished/access";
import { checkedParams } from "@unpublished/conditions";
import { allow, field, type RuleRecord, related } from "@unpublished/contracts";
import { accessOf, ana, ben, ids, ticket } from "./support/desk.ts";

type Given = { readonly record: RuleRecord; readonly principal: { readonly member: never } };
const titled =
  (value: string) =>
  ({ record }: Given) =>
    record.title.eq(value);
const grant = (right: string, rule: object) => allow(right, rule as never);

const nothing = (principals: readonly Principal[], { ruleOf }: Access, right = "ticket.read") => {
  const { never, where } = ruleOf(principals, right);
  assert.deepEqual([never, where], [true, { or: [] }]);
};

test("RFC 22 rules 28 and 29: the rule of a member with two roles, whole, and nobody can change it", () => {
  const { ruleOf } = accessOf({
    agent: [
      grant("ticket.read", { where: titled("a"), fields: ["title"] }),
      grant("ticket.update", { where: titled("a"), fields: ["title"] }),
      grant("ticket.update", { where: titled("a"), check: titled("b"), fields: ["team"] }),
    ],
    billing: [grant("ticket.update", { where: titled("a"), check: titled("a"), fields: ["billingNotes"] })],
  });
  const is = (value: string) => ({ field: { owner: "app", id: "fld_title" }, op: "eq", form: "text", value });
  const params = { [checkedParams]: { member: ids.ana } };
  const rule = ruleOf([ana("agent", "billing", "agent")], "ticket.update");
  assert.deepEqual(rule, {
    never: false,
    sides: [
      {
        parts: [
          { before: is("a"), after: is("a"), fields: new Set(["app.fld_title", "app.fld_billingNotes"]) },
          { before: is("a"), after: is("b"), fields: new Set(["app.fld_team"]) },
        ],
      },
    ],
    must: [],
    where: { and: [{ or: [is("a"), is("a")] }] },
    params,
  });
  assert.deepEqual(ruleOf([ana("agent")], "ticket.read"), {
    never: false,
    sides: [{ parts: [{ before: is("a"), fields: new Set(["app.fld_title"]) }] }],
    must: [],
    where: { and: [{ or: [is("a")] }] },
    params,
  });
  assertFrozen(rule);
  const fields = rule.sides[0]?.parts[0]?.fields as Set<string>;
  assert.throws(() => fields.add("app.fld_lead"), /never changes/);
  assert.throws(() => fields.delete("app.fld_title"), /never changes/);
  assert.throws(() => fields.clear(), /never changes/);
});

function assertFrozen(value: unknown): void {
  if (typeof value === "object" && value !== null) {
    assert.ok(Object.isFrozen(value), JSON.stringify(value));
    for (const key of Reflect.ownKeys(value)) {
      assertFrozen(Reflect.get(value, key));
    }
  }
}

test("RFC 22 rule 28: without a grant for the right the rule fits nothing", () => {
  const access = accessOf({ agent: [allow("ticket.read")], constructor: [allow("ticket.update")] });
  nothing([], access);
  nothing([ana()], access);
  nothing([ana("nobody", "constructor", "__proto__", "toString")], access);
  nothing([ana("agent")], access, "ticket.update");
  nothing([ana("agent")], access, "toString");
  nothing([ana("agent"), ben("constructor")], access);
  assert.equal(access.ruleOf([ana("constructor")], "ticket.update").never, false);
  // A list with a hole, such as one that was made with a length and not filled.
  nothing(new Array(1), access);
  const withHole = [ana("agent")];
  withHole[2] = ana("agent");
  nothing(withHole, access);
});

test("RFC 22 rules 27 and 31: an agent has nothing yet, and nobody else is taken for a member", () => {
  const access = accessOf({ agent: [allow("ticket.read")] });
  const person = { member: ids.ana, roles: ["agent"] };
  const agent: Principal = { kind: "agent", chain: [{ roles: ["agent"] }], actsFor: person };
  nothing([agent], access);
  nothing([ana("agent"), agent], access);
  for (const wrong of [person, { ...person, kind: "agnet" }, { ...agent, roles: ["agent"] }, null, "member"]) {
    nothing([wrong as never], access);
  }
  for (const kind of ["service", "system"] as const) {
    const rule = access.ruleOf([{ kind, roles: ["agent"], member: ids.ana } as Principal], "ticket.read");
    assert.deepEqual([rule.never, rule.params], [false, { [checkedParams]: {} }]);
  }
});

test("RFC 22 rule 28: two principals are never joined, neither for the record nor for a field", () => {
  const { ruleOf } = accessOf({
    a: [grant("ticket.read", { where: titled("a") }), grant("ticket.update", { fields: ["title"] })],
    b: [grant("ticket.read", { where: titled("b") }), grant("ticket.update", { fields: ["team"] })],
  });
  const both = [ana("a"), ben("b")];
  const ask = (rule: Rule, title: string, ...fields: string[]) =>
    decide({
      ...{ rule, reading: "new record", record: ticket({ title }), after: "no change" },
      fields: fields.map((id) => ({ owner: "app", id })),
    });
  for (const title of ["a", "b"]) {
    assert.deepEqual(ask(ruleOf(both, "ticket.read"), title), { ok: false, code: "access.denied" });
  }
  for (const id of ["fld_title", "fld_team"]) {
    assert.deepEqual(ask(ruleOf(both, "ticket.update"), "a", id), {
      ...{ ok: false, code: "access.field_denied", fields: [{ owner: "app", id }] },
    });
  }
});

test("RFC 22 rule 28: `principal.member` is worked out for each member by itself", () => {
  const { ruleOf } = accessOf({
    lead: [grant("ticket.read", { where: ({ record, principal }: Given) => record.lead.eq(principal.member) })],
  });
  const ask = (lead: string, ...principals: Principal[]) =>
    decide({
      ...{ rule: ruleOf(principals, "ticket.read"), reading: "new record", record: ticket({ lead }) },
      ...{ after: "no change", fields: [] },
    }).ok;
  assert.equal(ask(ids.ana, ana("lead")), true);
  assert.equal(ask(ids.ben, ben("lead")), true);
  assert.equal(ask(ids.ana, ana("lead"), ben("lead")), false);
  assert.equal(ask(ids.ben, ana("lead"), ben("lead")), false);
  assert.equal(ask(ids.ana, ana("lead"), ana("lead")), true);
  // It is no ID, so it is as good as none.
  assert.equal(ask("ana", { kind: "member", member: "ana", roles: ["lead"] }), false);
});

test("RFC 22 rule 28: the second member has a param of its own in every form of a condition", () => {
  const mine = ({ record, principal }: Given) =>
    related(record, "task.ticket")
      .none((task) => field(task.ticket as never, "lead").eq(principal.member))
      .and(
        related(record, "task.ticket").some((task) => field(task.ticket as never, "lead").ne(principal.member)),
        record.title.eq("member"),
        // Here the plain form asks whether the param is missing.
        related(record, "task.ticket").none((task) => field(task, "ticket").eq(principal.member)),
      );
  const { ruleOf } = accessOf({ lead: [grant("ticket.update", { where: mine })] });
  const { sides, params } = ruleOf([ana("lead"), ben("lead")], "ticket.update");
  const [first, second] = sides.map(({ parts }) => JSON.stringify([parts[0]?.before, parts[0]?.after]));
  for (const form of ['"some"', '"none"', '"and"', '"or"', '"isMissing":"member"', '{"param":"member"}']) {
    assert.ok(first?.includes(form), form);
  }
  const renamed = first
    ?.replaceAll('"isMissing":"member"', '"isMissing":"member2"')
    .replaceAll('{"param":"member"}', '{"param":"member2"}');
  assert.equal(second, renamed);
  assert.deepEqual(params, { [checkedParams]: { member: ids.ana, member2: ids.ben } });
});
