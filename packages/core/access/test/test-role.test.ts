// The role `test.all` for tests of an app (RFC 33 rule 14).
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, type Principal, type Question } from "@unpublished/access";
import { allow, defineRestriction, defineRole } from "@unpublished/contracts";
import { ana, check, problemsOf, ticket } from "./support/desk.ts";

const kit: Principal = { kind: "system", roles: ["test.all"] };
function accessWith(values: Readonly<Record<string, unknown>>, more: Parameters<typeof check>[1]) {
  const outcome = check(values, more);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.access;
}
const skip = { owner: "csat", id: "fld_skip" };
const title = { owner: "app", id: "fld_title" };

test("RFC 33 rule 14: test.all reads and changes every field, also one that a plugin added", () => {
  const { ruleOf } = accessWith(
    { "a.ts agent": defineRole("agent", { grants: [allow("ticket.read")] }) },
    { testRole: true },
  );
  const all = ["app.fld_billingNotes", "app.fld_lead", "app.fld_team", "app.fld_title", "csat.fld_skip"];
  for (const right of ["ticket.read", "ticket.create", "ticket.update"]) {
    const covered: Iterable<string> = ruleOf([kit], right).sides[0]?.parts[0]?.fields ?? [];
    assert.deepEqual([...covered].sort(), all, right);
  }
  const [survey] = ruleOf([kit], "csat.survey.read").sides[0]?.parts ?? [];
  assert.deepEqual([...(survey?.fields ?? [])].sort(), ["app.fld_note", "csat.fld_answer"]);
  const [usual] = ruleOf([ana("agent")], "ticket.read").sides[0]?.parts ?? [];
  assert.ok(!usual?.fields.has("csat.fld_skip"));
  const change = { record: ticket(), after: ticket({ skip: "yes" }), fields: [skip, title] };
  assert.deepEqual(decide({ ...change, rule: ruleOf([kit], "ticket.update"), reading: ruleOf([kit], "ticket.read") }), {
    ok: true,
  });
});

test("RFC 33 rule 14: a restriction refuses test.all too", () => {
  const titled = defineRestriction("ticket.update", {
    must: ({ record }) => (record as never as { title: { isSet(): never } }).title.isSet(),
    message: "It has no title",
  });
  const { ruleOf } = accessWith({ "a.ts titled": titled }, { testRole: true });
  const question = (value: string | null): Question => ({
    ...{ rule: ruleOf([kit], "ticket.update"), reading: ruleOf([kit], "ticket.read"), fields: [] },
    ...{ record: ticket(value === null ? {} : { title: value }), after: "no change" },
  });
  assert.deepEqual(decide(question("a")), { ok: true });
  assert.deepEqual(decide(question(null)), { ok: false, code: "access.restricted", message: "It has no title" });
});

test("test.all is unknown unless it is asked for, and no file can make it", () => {
  for (const more of [{}, { testRole: undefined }, { testRole: false }]) {
    const { ruleOf } = accessWith({}, more);
    assert.deepEqual(
      [ruleOf([kit], "ticket.read").never, ruleOf([ana("test.all")], "report.send").never],
      [true, true],
    );
  }
  const outcome = check({ "a.ts all": defineRole("test.all", { grants: [] }) }, { testRole: true });
  assert.deepEqual(
    problemsOf(outcome).map(({ code, where }) => [code, where]),
    [["access.invalid_rule", ["access/a.ts: all: name"]]],
  );
});
