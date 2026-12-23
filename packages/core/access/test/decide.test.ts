// Whether a right holds for one record (RFC 22 rules 30 and 36, S-025.3).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Decision, decide, type Question, type Rule } from "@unpublished/access";
import type { Item, Plain } from "@unpublished/conditions";
import { allow, except, type RuleRecord } from "@unpublished/contracts";
import { accessOf, ana, ids, ticket } from "./support/desk.ts";

type Given = { readonly record: RuleRecord };
type Values = Readonly<Record<string, Item>>;
const grant = (right: string, rule: object) => allow(right, rule as never);
const titled =
  (value: string) =>
  ({ record }: Given) =>
    record.title.eq(value);

const app = (name: string) => ({ owner: "app", id: `fld_${name}` });
const denied: Decision = { ok: false, code: "access.denied" };
const notFound: Decision = { ok: false, code: "data.not_found" };
const fieldDenied = (...names: string[]): Decision => ({
  ...{ ok: false, code: "access.field_denied", fields: names.map(app) },
});
const yes: Decision = { ok: true };

/** A change of a record that everybody may read. */
const change = (rule: Rule, before: Values, after: Values | Question["after"], ...names: string[]) =>
  decide({
    ...{ rule, reading: everyRecord, record: ticket(before), fields: names.map(app) },
    after: typeof after === "string" ? after : ticket(after as Values),
  });
const everyRecord = accessOf({ reader: [allow("ticket.read")] }).ruleOf([ana("reader")], "ticket.read");
const never = accessOf({}).ruleOf([ana("reader")], "ticket.read");

test("RFC 22 rule 30: the state before by one grant never goes with the state after by another", () => {
  const { ruleOf } = accessOf({
    writer: [grant("ticket.update", { where: titled("draft") })],
    approver: [grant("ticket.update", { where: titled("approved") })],
    chief: [allow("ticket.update")],
  });
  const approve = (...roles: string[]) =>
    change(ruleOf([ana(...roles)], "ticket.update"), { title: "draft" }, { title: "approved" }, "title");
  assert.deepEqual(approve("writer", "approver"), denied);
  assert.deepEqual(approve("writer", "approver", "chief"), yes);
});

test("RFC 22 rule 30: each changed field needs a part that fits before and after", () => {
  const lead = ({ record }: Given) => record.lead.isSet();
  const { ruleOf } = accessOf({
    titles: [grant("ticket.update", { where: titled("a"), fields: ["title"] })],
    notes: [grant("ticket.update", { where: lead, fields: ["billingNotes"] })],
  });
  const rule = ruleOf([ana("titles", "notes")], "ticket.update");
  const before = { title: "a", lead: ids.ana };
  assert.deepEqual(change(rule, before, before, "title", "billingNotes"), yes);
  assert.deepEqual(change(rule, before, { title: "a" }, "title", "billingNotes"), fieldDenied("billingNotes"));
});

test("S-025.3 a change needs one grant that covers this record and this field", () => {
  const { ruleOf } = accessOf({
    agent: [
      grant("ticket.update", { where: ({ record }: Given) => record.team.eq(ids.red), fields: ["title", "team"] }),
    ],
    billing: [grant("ticket.update", { fields: ["billingNotes"] })],
  });
  const agent = ruleOf([ana("agent")], "ticket.update");
  const both = ruleOf([ana("agent", "billing")], "ticket.update");
  const red = { team: ids.red };
  const blue = { team: ids.blue };
  assert.deepEqual(change(agent, red, red, "title"), yes);
  // Nobody compares the value with the one that is there.
  assert.deepEqual(change(agent, red, red, "billingNotes"), fieldDenied("billingNotes"));
  assert.deepEqual(change(agent, red, blue, "team"), denied);
  assert.deepEqual(change(both, red, red, "title", "billingNotes"), yes);
  assert.deepEqual(change(both, blue, blue, "billingNotes"), yes);
  assert.deepEqual(change(both, blue, blue, "title"), fieldDenied("title"));
  assert.deepEqual(change(both, red, blue, "team"), fieldDenied("team"));
});

test("S-025.3 a grant may allow a wider state after the change", () => {
  const where = ({ record }: Given) => record.team.eq(ids.red);
  const check = ({ record }: Given) => record.team.isSet();
  const { ruleOf } = accessOf({ agent: [grant("ticket.update", { where, check })] });
  const rule = ruleOf([ana("agent")], "ticket.update");
  assert.deepEqual(change(rule, { team: ids.red }, { team: ids.blue }, "team"), yes);
  assert.deepEqual(change(rule, { team: ids.blue }, { team: ids.red }, "team"), denied);
  assert.deepEqual(change(rule, { team: ids.red }, {}, "team"), denied);
});

const title = (value: string): Plain => ({ field: app("title"), op: "ne", form: "text", value });
/** By hand, because no app can write a restriction yet. */
const withMust = (rule: Rule, ...values: string[]): Rule => ({
  ...rule,
  must: values.map((value) => ({ must: title(value), message: `not ${value}` })),
});
const restricted = (value: string): Decision => ({
  ...{ ok: false, code: "access.restricted", message: `not ${value}` },
});

test("RFC 22 rule 36: the first line that applies is the answer, and says no more", () => {
  const { ruleOf } = accessOf({ agent: [grant("ticket.update", { where: titled("a"), fields: ["title"] })] });
  const rule = withMust(ruleOf([ana("agent")], "ticket.update"), "b", "a", "a");
  const open = withMust(
    accessOf({ agent: [allow("ticket.update")] }).ruleOf([ana("agent")], "ticket.update"),
    "b",
    "c",
  );
  const ask = (more: Partial<Question>) =>
    decide({
      ...{ rule, reading: everyRecord, record: ticket({ title: "a" }), after: "no change" },
      ...{ fields: [app("lead"), app("title"), app("team")], ...more },
    });
  const wrong = { record: ticket({ title: "b" }) };
  assert.deepEqual(ask({ reading: never }), notFound);
  assert.deepEqual(ask({ reading: never, rule: never }), notFound);
  assert.deepEqual(ask({ reading: withMust(everyRecord, "a") }), notFound);
  assert.deepEqual(ask({ ...wrong, reading: never }), notFound);
  assert.deepEqual(ask(wrong), denied);
  assert.deepEqual(ask({ rule: never }), denied);
  assert.deepEqual(ask({ rule: withMust(never, "a") }), denied);
  assert.deepEqual(ask({}), restricted("a"));
  assert.deepEqual(ask({ rule: open, ...wrong, fields: [] }), restricted("b"));
  assert.deepEqual(ask({ rule: open, after: ticket({ title: "c" }), fields: [] }), restricted("c"));
  assert.deepEqual(ask({ rule: withMust(rule) }), fieldDenied("lead", "team"));
  assert.deepEqual(ask({ rule: withMust(rule), fields: [app("title")] }), yes);
});

test("RFC 22 rule 28: a rule fits nothing if it says so, and also if it has no side", () => {
  for (const rule of [
    { ...everyRecord, never: true },
    { ...everyRecord, sides: [] },
  ]) {
    assert.deepEqual(change(rule, {}, "no change"), denied);
    const asked = { rule: everyRecord, record: ticket(), after: "no change", fields: [] } as const;
    assert.deepEqual(decide({ ...asked, reading: rule }), notFound);
  }
});

test("RFC 22 rule 36: a new record, and a change whose end is not known yet", () => {
  const { ruleOf } = accessOf({ agent: [grant("ticket.update", { where: titled("a") })] });
  const rule = ruleOf([ana("agent")], "ticket.update");
  const ask = (more: Partial<Question>) =>
    decide({ rule, reading: "new record", record: ticket({ title: "a" }), after: "no change", fields: [], ...more });
  assert.deepEqual(ask({}), yes);
  assert.deepEqual(ask({ record: ticket() }), denied);
  assert.deepEqual(ask({ rule: withMust(rule, "a") }), restricted("a"));
  assert.deepEqual(ask({ fields: [{ owner: "csat", id: "fld_skip" }] }), {
    ...{ ok: false, code: "access.field_denied", fields: [{ owner: "csat", id: "fld_skip" }] },
  });
  assert.deepEqual(ask({ after: "not known yet" }), yes);
  assert.deepEqual(ask({ after: ticket({ title: "b" }) }), denied);
  // After a change nobody asks whether the record can still be read.
  const reading = accessOf({ agent: [grant("ticket.read", { where: titled("a") })] }).ruleOf(
    [ana("agent")],
    "ticket.read",
  );
  const open = accessOf({ agent: [allow("ticket.update")] }).ruleOf([ana("agent")], "ticket.update");
  assert.deepEqual(ask({ rule: open, reading, after: ticket({ title: "b" }) }), yes);
});

test("RFC 22 rule 36: with a declared action only its own right falls away", () => {
  const ask = (more: Partial<Question>) =>
    decide({
      ...{ rule: never, reading: everyRecord, record: ticket({ title: "a" }), after: "no change" },
      ...{ fields: [app("title")], declared: true, ...more },
    });
  assert.deepEqual(ask({}), yes);
  assert.deepEqual(ask({ declared: false }), denied);
  assert.deepEqual(ask({ reading: never }), notFound);
  assert.deepEqual(ask({ rule: withMust(never, "a") }), restricted("a"));
  assert.deepEqual(ask({ rule: withMust(never, "b"), after: ticket({ title: "b" }) }), restricted("b"));
});

test("RFC 22 rule 36: who leaves something out gets an error, never a yes", () => {
  const good = { rule: everyRecord, reading: everyRecord, record: ticket(), after: "no change", fields: [] };
  const cases: [wrong: object, name: string][] = [
    [{ rule: undefined }, "rule"],
    [{ rule: {} }, "rule"],
    [{ reading: undefined }, "reading"],
    [{ reading: null }, "reading"],
    [{ reading: "new" }, "reading"],
    [{ reading: {} }, "reading"],
    [{ record: undefined }, "record"],
    [{ record: {} }, "record"],
    [{ after: undefined }, "after"],
    [{ after: null }, "after"],
    [{ after: "unknown" }, "after"],
    [{ fields: undefined }, "fields"],
    [{ declared: "no" }, "declared"],
    [{ reading: undefined, after: undefined }, "reading, after"],
  ];
  assert.deepEqual(decide(good as never), yes);
  for (const [wrong, name] of cases) {
    assert.throws(() => decide({ ...good, ...wrong } as never), new TypeError(`decide has to know: ${name}.`));
  }
});

test("RFC 22 rules 8 and 36: a field that no grant names is refused", () => {
  const { ruleOf } = accessOf({
    all: [allow("ticket.update")],
    most: [grant("ticket.update", { fields: except("title") })],
    skip: [grant("ticket.update", { fields: ["csat.skip"] })],
  });
  const ask = (role: string, owner: string, id: string) =>
    decide({
      ...{ rule: ruleOf([ana(role)], "ticket.update"), reading: everyRecord, record: ticket(), after: ticket() },
      fields: [{ owner, id }],
    }).ok;
  const unknown: [string, string][] = [
    ["app", "id"],
    ["app", "version"],
    ["core", "createdBy"],
    ["app", "fld_nothing"],
    ["csat", "fld_skip"],
    ["csat", "fld_title"],
  ];
  for (const role of ["all", "most"]) {
    for (const [owner, id] of unknown) {
      assert.equal(ask(role, owner, id), false, `${role} ${owner}.${id}`);
    }
  }
  assert.equal(ask("all", "app", "fld_title"), true);
  assert.equal(ask("most", "app", "fld_title"), false);
  assert.equal(ask("skip", "csat", "fld_skip"), true);
});
