// What `can` says to each kind of caller. The answers are those that a sum and an action give to the same people.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "@unpublished/access";
import { allow, defineRestriction, defineRole, type RuleRecord } from "@unpublished/contracts";
import { ana, check, ids } from "./support/desk.ts";

const mine = { where: ({ record }: { record: RuleRecord }) => record.title.eq("a") };
const roles = {
  "a.ts all": defineRole("all", { grants: [allow("ticket.read"), allow("ticket.close"), allow("ticket.delete")] }),
  // The title is open only on some of the tickets that they read.
  "a.ts some": defineRole("some", {
    grants: [
      allow("ticket.read", { ...mine, fields: ["title"] } as never),
      allow("ticket.read", { fields: ["team"] }),
      allow("ticket.close", mine as never),
    ],
  }),
  "a.ts noTitle": defineRole("no-title", { grants: [allow("ticket.read", { fields: ["team"] })] }),
  "a.ts limit": defineRestriction("ticket.delete", { must: mine.where as never, message: "No." }),
};
const outcome = check(roles);
assert.ok(outcome.ok);
const { hasRight } = outcome.access;
const agent = (own: string, its: string): Principal => ({
  ...{ kind: "agent", chain: [{ roles: [its] }], actsFor: { member: ids.ana, roles: [own] } },
});
/** Whether they read the title everywhere, may close each ticket, and may delete each ticket. */
const answers = (who: readonly Principal[], mayOnlyRead = false) =>
  [["ticket.read", "title"], ["ticket.close"], ["ticket.delete"]].map((asked) => hasRight(who, { asked, mayOnlyRead }));

test("(S) can says yes only if each side of the caller has the right everywhere, and no restriction stands on it", () => {
  assert.deepEqual(
    {
      all: answers([ana("all")]),
      some: answers([ana("some")]),
      // One role opens the title on some tickets, and the other opens all tickets without it.
      "two roles": answers([ana("some", "no-title")]),
      "all and some": answers([ana("some", "all")]),
      "no role": answers([ana()]),
      "nobody signed in": answers([]),
      "a token that only reads": answers([ana("all")], true),
      "an agent with less than its person": answers([agent("all", "some")]),
      "a person with less than the agent": answers([agent("some", "all")]),
      "a service": answers([{ kind: "service", roles: ["all"] }]),
      "a plugin with less than the caller": answers([ana("all"), { kind: "system", roles: ["csat.system"] }]),
    },
    {
      all: [true, true, false],
      some: [false, false, false],
      "two roles": [false, false, false],
      "all and some": [true, true, false],
      "no role": [false, false, false],
      "nobody signed in": [false, false, false],
      "a token that only reads": [true, false, false],
      "an agent with less than its person": [false, false, false],
      "a person with less than the agent": [false, false, false],
      "a service": [true, true, false],
      "a plugin with less than the caller": [false, false, false],
    },
  );
});

test("(S) can throws where a yes or a no would be about something else", () => {
  const throws = (asked: readonly unknown[], message: RegExp, who: readonly Principal[] = [ana("all")]) =>
    assert.throws(() => hasRight(who, { asked }), { name: "TypeError", message });
  throws(["ticket.raed", "title"], /There is no right "ticket\.raed"\. Did you mean "ticket\.read"\?/u);
  throws(["ticket.read", "titel"], /ticket has no field "titel"\. Did you mean "title"\?/u);
  throws(["ticket.read", undefined], /leave it out to ask about the right alone/u);
  throws(["ticket.close", "title"], /takes a field only with a right to read/u);
  throws(["ticket.read", "title"], /rights of a role and not of a person/u, [{ kind: "system", roles: ["all"] }]);
});
