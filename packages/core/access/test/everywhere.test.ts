// Whether a field can be read on every record that somebody can read (RFC 22 rule 35).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Access, Principal } from "@unpublished/access";
import { allow, type RuleRecord } from "@unpublished/contracts";
import { accessOf, ana, ids } from "./support/desk.ts";

const app = (id: string) => ({ owner: "app", id });
const some = (value: string, ...fields: string[]) =>
  allow("ticket.read", { where: ({ record }: { record: RuleRecord }) => record.title.eq(value), fields } as never);
const all = (...fields: string[]) => allow("ticket.read", { fields } as never);
const everywhere = (access: Access, principals: readonly Principal[], name = "title") =>
  access.everywhere(principals, app("col_ticket"), app(`fld_${name}`));

test("RFC 22 rule 35: a field counts if each part covers it, or one without a condition does", () => {
  const both = ({ record }: { record: RuleRecord }) => record.title.eq("a").and(record.team.isSet());
  const cases: [grants: readonly unknown[], isEverywhere: boolean][] = [
    [[some("a", "title"), some("b", "title", "team")], true],
    [[some("a", "team"), all("title")], true],
    [[some("a", "title"), some("b", "team")], false],
    [[some("a", "title"), all("team")], false],
    [[some("a", "title")], true],
    [[allow("ticket.read", { where: both, fields: ["title"] } as never), some("b", "team")], false],
    [[all("team")], false],
    // The rule says "each of its parts", which would be so if there is none.
    [[], false],
    [[allow("ticket.update")], false],
  ];
  for (const [grants, isEverywhere] of cases) {
    assert.equal(everywhere(accessOf({ agent: grants }), [ana("agent")]), isEverywhere);
  }
});

test("RFC 22 rule 35: every side has to say so, and nobody reads nothing", () => {
  const access = accessOf({ title: [all("title")], team: [all("team")], both: [all("title", "team")] });
  const agent = (own: string, its: string): Principal => ({
    ...{ kind: "agent", chain: [{ roles: [its] }], actsFor: { member: ids.ana, roles: [own] } },
  });
  assert.equal(everywhere(access, [agent("title", "both")]), true);
  assert.equal(everywhere(access, [agent("title", "team")]), false);
  assert.equal(everywhere(access, [agent("team", "title")]), false);
  assert.equal(everywhere(access, [ana("title"), ana("team")]), false);
  assert.equal(everywhere(access, [ana("title", "team")]), true);
  assert.equal(everywhere(access, []), false);
  assert.equal(everywhere(access, new Array(1)), false);
});

test("RFC 22 rules 9 and 35: a system field counts with each grant, and what does not exist never", () => {
  const access = accessOf({ agent: [some("a", "title")], other: [allow("ticket.read"), allow("csat.survey.read")] });
  const ticket = app("col_ticket");
  assert.equal(access.everywhere([ana("agent")], ticket, { system: "createdAt" }), true);
  assert.equal(access.everywhere([ana()], ticket, { system: "createdAt" }), false);
  assert.equal(everywhere(access, [ana("other")]), true);
  assert.equal(everywhere(access, [ana("other")], "nothing"), false);
  assert.equal(access.everywhere([ana("other")], ticket, { owner: "csat", id: "fld_title" }), false);
  assert.equal(access.everywhere([ana("other")], ticket, { owner: "csat", id: "fld_skip" }), false);
  assert.equal(access.everywhere([ana("other")], app("col_nothing"), app("fld_title")), false);
  assert.equal(access.everywhere([ana("other")], app("col_survey"), { system: "id" }), false);
});

test("RFC 21 rule 38: whoever may not read an amount everywhere may not ask for its currency either", () => {
  const title = { currencyOf: app("fld_title") };
  const asks = (...grants: readonly unknown[]) =>
    accessOf({ agent: grants }).everywhere([ana("agent")], app("col_ticket"), title);
  assert.deepEqual([asks(all("title")), asks(all("team"))], [true, false]);
});
