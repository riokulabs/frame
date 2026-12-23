// A field that a plugin added has one name in every role and condition, and nobody has it before a role names it
// (RFC 49 rules 9, 16 and 19, RFC 22 rules 8 and 11).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide } from "@unpublished/access";
import { allow, defineRestriction, defineRole, except, field, type RuleRecord } from "@unpublished/contracts";
import type { Field } from "@unpublished/schema";
import { action, added, ana, check, collection, link, modelWith, pointing, problemsOf, text } from "./support/desk.ts";
import { loaded, type Row, readable, type World } from "./support/world.ts";

type Given = { readonly record: RuleRecord };
type Rule = {
  readonly where?: (given: Given) => unknown;
  readonly fields?: readonly string[] | ReturnType<typeof except>;
};
const grant = (right: string, rule: Rule = {}) => allow(right, rule as never);
const role = (...grants: ReturnType<typeof grant>[]) => ({ "a.ts agent": defineRole("agent", { grants }) });

const yesOrNo = (name: string, owner: string): Field =>
  added({ owner, id: `fld_${name}`, name, type: "boolean", required: false });
const [skip, late] = [yesOrNo("skip", "csat"), yesOrNo("late", "my-key")];
const model = {
  ...modelWith(),
  collections: [
    collection("ticket", [text("title"), text("notes"), link("customer", "customer"), skip, late]),
    { ...collection("customer", [text("name"), skip]), pointedAtBy: [pointing("ticket", "customer")] },
  ],
};
const checked = (values: Readonly<Record<string, unknown>>, more: Parameters<typeof check>[1] = {}) =>
  check(values, { model, ...more });
function accessOf(...given: Parameters<typeof checked>) {
  const outcome = checked(...given);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}
const fieldRights = ["ticket.read", "ticket.create", "ticket.update"];
const coveredBy = (right: string, rule: Rule, more?: Parameters<typeof check>[1]) => {
  const { sides } = accessOf(role(grant(right, rule)), more).ruleOf([ana("agent")], right);
  return [...(sides[0]?.parts[0]?.fields ?? [])].sort();
};

test("(S) RFC 49 rule 16: a field that a plugin added is closed until a grant names it", () => {
  const own = ["app.fld_customer", "app.fld_notes", "app.fld_title"];
  for (const right of fieldRights) {
    assert.deepEqual(coveredBy(right, {}), own, right);
    assert.deepEqual(coveredBy(right, { fields: except() }), own, right);
    assert.deepEqual(coveredBy(right, { fields: except("notes") }), ["app.fld_customer", "app.fld_title"], right);
    assert.deepEqual(coveredBy(right, { fields: except("csat_skip") }), own, right);
    assert.deepEqual(coveredBy(right, { fields: ["title", "csat_skip"] }), ["app.fld_title", "csat.fld_skip"], right);
    assert.deepEqual(coveredBy(right, { fields: ["my-key_late"] }), ["my-key.fld_late"], right);
  }
});

test("(S) RFC 49 rule 16: what a plugin may do with its own field gives it to nobody else", () => {
  const runsAs = { role: "csat.system", grants: [{ right: "ticket.read", fields: ["csat_skip"] }] };
  const plugins = [{ key: "csat", package: "@kite/csat", runsAs, mayUse: ["ticket.read"] }];
  const { ruleOf } = accessOf(role(grant("ticket.read")), { plugins });
  const covers = (rule: ReturnType<typeof ruleOf>) =>
    rule.sides.map(({ parts }) => parts.some(({ fields }) => fields.has("csat.fld_skip")));
  assert.deepEqual(covers(ruleOf([{ kind: "system", roles: ["csat.system"] }], "ticket.read")), [true]);
  assert.deepEqual(covers(ruleOf([ana("agent")], "ticket.read")), [false]);
});

test("RFC 22 rule 8: the owner of a field counts, and not how its name looks", () => {
  const ofApp: Field = { owner: "app", id: "fld_mine", name: "csat_skip", type: "boolean", required: false };
  const own = { model: { ...model, collections: [collection("ticket", [text("title"), ofApp])] } };
  assert.deepEqual(coveredBy("ticket.read", {}, own), ["app.fld_mine", "app.fld_title"]);
});

test("(S) RFC 49 rule 9: the name with a dot is refused in a list of fields, and the message has the right one", () => {
  for (const right of fieldRights) {
    for (const [fields, place] of [
      [["title", "csat.skip"], "fields[1]"],
      [except("csat.skip"), "fields.except[0]"],
    ] as const) {
      assert.deepEqual(problemsOf(checked(role(grant(right, { fields })))), [
        {
          ...{ code: "access.invalid_rule", message: 'ticket has no field "csat.skip".' },
          ...{
            where: [`access/a.ts: agent: grants[0].${place}`],
            fix: 'write "csat_skip", the name of the field that a plugin added.',
          },
        },
      ]);
    }
  }
});

const old: readonly [where: (given: Given) => unknown, right: string][] = [
  [({ record }) => record.csat.skip.eq(true), "csat_skip"],
  [({ record }) => field(record, "csat.skip").eq(true), "csat_skip"],
  [({ record }) => record.csat.skip.eq(true).not().and(record.title.eq("a")), "csat_skip"],
  [({ record }) => field(record.customer, "csat.skip").eq(true), "csat_skip"],
  [({ record }) => record.customer.csat.skip.eq(true), "csat_skip"],
  [({ record }) => field(record, "my-key.late").eq(true), "my-key_late"],
];

test("(S) RFC 49 rule 9: the name with a dot is refused in a condition and in a restriction, and never passed over", () => {
  for (const [where, right] of old) {
    const inRole = checked(role(grant("ticket.read", { where })));
    const inRestriction = checked({
      "b.ts held": defineRestriction("ticket.update", { must: where as never, message: "It is held." }),
    });
    for (const outcome of [inRole, inRestriction]) {
      const [problem, ...others] = problemsOf(outcome);
      assert.deepEqual(others, [], String(where));
      assert.equal(problem?.code, "access.invalid_rule", String(where));
      assert.equal(problem?.fix, `write "${right}", the name of the field that a plugin added.`, String(where));
    }
  }
});

const tickets: World = {
  ticket: [
    { id: "t1", title: "skipped", skip: true, customer: "c1" },
    { id: "t2", title: "asked", skip: false, late: true, customer: "c2" },
    { id: "t3", title: "never set" },
  ],
  customer: [
    { id: "c1", name: "Kim", skip: false },
    { id: "c2", name: "Lee", skip: true },
  ],
};

test("RFC 22 rule 11: a condition names an added field, also with a hyphen and behind a relation", () => {
  const cases: [where: (given: Given) => unknown, fits: string[]][] = [
    [({ record }) => record.csat_skip.eq(true), ["skipped"]],
    [({ record }) => record.csat_skip.isEmpty(), ["never set"]],
    [({ record }) => field(record, "my-key_late").eq(true), ["asked"]],
    [({ record }) => record.customer.csat_skip.eq(true), ["asked"]],
    [({ record }) => field(record.customer, "csat_skip").eq(false), ["skipped"]],
  ];
  for (const [where, fits] of cases) {
    assert.deepEqual(readable(accessOf(role(grant("ticket.read", { where }))), [ana("agent")], tickets), fits);
  }
});

const { params } = accessOf({}).ruleOf([], "ticket.read");
const row = (values: Row) => loaded(tickets, values, params);
const skipOnly = [{ owner: "csat", id: "fld_skip" }];

test("(S) RFC 49 rule 19: a restriction that names an added field holds", () => {
  const { ruleOf } = accessOf({
    ...role(grant("ticket.update"), grant("ticket.read")),
    "b.ts held": defineRestriction("ticket.update", {
      ...{ must: ({ record }) => record.csat_skip.ne(true), message: "It is held." },
    }),
  });
  const [rule, reading] = [ruleOf([ana("agent")], "ticket.update"), ruleOf([ana("agent")], "ticket.read")];
  const change = (values: Row) =>
    decide({ rule, reading, record: row(values), after: row({ ...values, title: "b" }), fields: [] });
  assert.deepEqual(change({ skip: true }), { ok: false, code: "access.restricted", message: "It is held." });
  assert.deepEqual(change({ skip: false }), { ok: true });
});

test("(S) RFC 22 rule 30: of two grants, the field is covered only on the records of the one that names it", () => {
  const titled =
    (title: string) =>
    ({ record }: Given) =>
      record.title.eq(title);
  const grants = (right: string) => [
    grant(right, { where: titled("a") }),
    grant(right, { where: titled("b"), fields: ["title", "csat_skip"] }),
  ];
  const { ruleOf } = accessOf(role(...grants("ticket.read"), ...grants("ticket.update")));
  const [reading, rule] = [ruleOf([ana("agent")], "ticket.read"), ruleOf([ana("agent")], "ticket.update")];
  const read = (title: string) =>
    decide({ rule: reading, reading: "new record", record: row({ title }), after: "no change", fields: skipOnly }).ok;
  assert.deepEqual([read("a"), read("b")], [false, true]);
  const change = (before: string, after: string) =>
    decide({
      ...{ rule, reading, fields: skipOnly },
      ...{ record: row({ title: before }), after: row({ title: after, skip: true }) },
    }).ok;
  assert.deepEqual(
    [change("b", "b"), change("a", "a"), change("a", "b"), change("b", "a")],
    [true, false, false, false],
  );
});

test("RFC 22 rules 24 and 25: a warning has the name that a role needs", () => {
  const needed = (one: Field): Field => ({ ...one, required: true }) as Field;
  const toTicket = (owner: string) => needed(added(link("ticket", "ticket", owner)));
  const parts = [toTicket("csat"), toTicket("my-key")];
  const withParts = { ...model, collections: [...model.collections, collection("message", [text("title"), ...parts])] };
  const outcome = checked(role(grant("message.read"), grant("message.create")), {
    ...{ model: withParts, catalog: [action("message.create", "collection")] },
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual(
    outcome.warnings.map(({ code, message, fix }) => [code, message, fix]),
    [
      [
        "access.wide_child",
        '"agent" can read a message whose csat_ticket it may not read: a record of ticket.',
        "add `record.csat_ticket.isReadable()` to the condition, with `and` if there is one already.",
      ],
      [
        "access.wide_child",
        '"agent" can read a message whose my-key_ticket it may not read: a record of ticket.',
        'add `field(record, "my-key_ticket").isReadable()` to the condition, with `and` if there is one already.',
      ],
      [
        "access.cannot_create",
        '"agent" may create a message, but may not give what each one needs: csat_ticket, my-key_ticket.',
        "name each of them in `fields` of one grant, or give it a default in the schema.",
      ],
    ],
  );
});
