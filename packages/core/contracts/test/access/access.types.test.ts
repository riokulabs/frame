// What the compiler refuses in a rule. When a line below `@ts-expect-error` begins to compile, the type check fails.
// The names of an app's own fields are not known to it: those are checked against the model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineAttribute, defineRestriction, defineRole, except, field, related } from "@unpublished/contracts";

test("RFC 22: what is no rule does not compile", () => {
  const refused = [
    // @ts-expect-error: a comparison of JavaScript gives a boolean, and no condition.
    allow("ticket.read", { where: ({ record }) => record.team === "blue" }),
    // @ts-expect-error: there is no `were`.
    allow("ticket.read", { were: () => true }),
    // @ts-expect-error: a rule that is there is never undefined.
    allow("ticket.read", { where: undefined }),
    // @ts-expect-error: one name is no list.
    allow("ticket.read", { fields: "title" }),
    // @ts-expect-error: `in` takes a list or an attribute, and the member is one ID.
    allow("ticket.read", { where: ({ record, principal }) => record.id.in(principal.member) }),
    // @ts-expect-error: the same for a field that is named.
    allow("ticket.read", { where: ({ record, principal }) => field(record, "team").in(principal.member) }),
    // @ts-expect-error: a field by itself is no condition.
    allow("ticket.read", { where: ({ record }) => record.id }),
    // @ts-expect-error: neither is the answer about related records.
    allow("ticket.read", { where: ({ record }) => related(record, "task.ticket").some(() => true) }),
    // @ts-expect-error: a list of rights holds only names.
    allow(["ticket.read", 1]),
    // @ts-expect-error: a restriction has a message.
    defineRestriction("ticket.read", { must: ({ record }) => record.id.isSet() }),
    // @ts-expect-error: an attribute names its collection.
    defineAttribute("teams", { where: ({ record }) => record.id.isSet() }),
    // @ts-expect-error: a role has grants.
    defineRole("agent", {}),
    // @ts-expect-error: a name is a text.
    except(1),
  ];
  assert.equal(refused.length, 13);
});
