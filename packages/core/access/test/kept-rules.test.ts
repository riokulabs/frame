// A rule is worked out once for each set of roles. Whoever asks next must never get what follows from somebody else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Access, onceEach, type Principal } from "@unpublished/access";
import { allow, defineRole } from "@unpublished/contracts";
import { ana, ben, ids } from "./support/desk.ts";
import { accessIn, app, type Given, readable, type World } from "./support/world.ts";

const where = (asked: (given: Given) => unknown, more = {}) => ({ where: asked, ...more }) as never;
const id = (number: number) => `0197f0c2-0000-7000-8000-${String(number).padStart(12, "0")}`;
const desk: World = {
  ticket: [
    { id: id(11), title: "a", lead: ids.ana },
    { id: id(12), title: "b", lead: ids.ben },
  ],
  message: [{ id: id(21), title: "to a", ticket: id(11), lead: ids.ana }],
};
const accessTo = () =>
  accessIn({
    "a.ts own": defineRole("own", {
      grants: [
        allow(
          "ticket.read",
          where(({ record, principal }) => record.lead.eq(principal.member)),
        ),
      ],
    }),
    "a.ts clerk": defineRole("clerk", {
      grants: [
        allow(
          "message.read",
          where(({ record }) => record.ticket.isReadable(), { history: true }),
        ),
      ],
    }),
    "a.ts finance": defineRole("finance", { grants: [allow("ticket.read")] }),
  });
/** Each order through one app of its own, so that either is the first who asks. In one try of an action, the second time is no other. */
const inBothOrders = <Given>(all: readonly Given[], look: (access: Access, one: Given) => unknown) =>
  [all, all.toReversed()].map((order) => {
    const access = accessTo();
    const seen = order.map((one) => look(access, one));
    const inOneTry = { ...accessTo(), ruleOf: onceEach(accessTo().ruleOf) };
    for (const _ of ["first", "again"]) {
      assert.deepEqual(
        order.map((one) => look(inOneTry, one)),
        seen,
      );
    }
    return order === all ? seen : seen.toReversed();
  });

test("(S) two members with one role, whose condition is about themselves, never see each other's records", () => {
  const seen = inBothOrders([ana("own"), ben("own")], (access, who) => readable(access, [who], desk, "ticket"));
  assert.deepEqual(seen, [
    [["a"], ["b"]],
    [["a"], ["b"]],
  ]);
});

test("(S) the same names of roles are another rule for a member, an agent, a system role and two who both have to be allowed", () => {
  const agentOfAna: Principal = {
    ...{ kind: "agent", chain: [{ roles: ["own"] }] },
    actsFor: { member: ids.ana, roles: ["own"] },
  };
  const callers: readonly (readonly Principal[])[] = [
    [ana("own")],
    [agentOfAna], // Both sides are about Ana.
    [ana("own"), ben("own")], // Each side is about somebody else, so no record passes both.
    [{ kind: "system", roles: ["own"] }], // It is nobody.
    [ana("own", "finance")],
    [ana("own"), { kind: "system", roles: ["finance"] }],
  ];
  const seen = inBothOrders(callers, (access, who) => readable(access, who, desk, "ticket"));
  const expected = [["a"], ["a"], [], [], ["a", "b"], ["a"]];
  assert.deepEqual(seen, [expected, expected]);
});

test("(S) who reads a record now does not get its past, whichever is asked first", () => {
  const seen = inBothOrders(["now", "past"], (access, asked) =>
    asked === "now"
      ? access.ruleOf([ana("own")], "ticket.read").never
      : access.pastOf([ana("own")], app("col_ticket")).never,
  );
  // The condition of the role does not open the past.
  assert.deepEqual(seen, [
    [false, true],
    [false, true],
  ]);
});

test("(S) a role that only opens what another rule follows counts too, now and for the past", () => {
  const roles = [["clerk"], ["clerk", "finance"], ["clerk", "gone"]];
  const seen = inBothOrders(roles, (access, names) => [
    readable(access, [ana(...names)], desk, "message").length,
    JSON.stringify(access.pastOf([ana(...names)], app("col_message")).where).includes("col_ticket"),
    JSON.stringify(access.pastOf([ana(...names)], app("col_message")).where) ===
      JSON.stringify(access.pastOf([ana("clerk")], app("col_message")).where),
  ]);
  const expected = [
    [0, true, true],
    [1, true, false],
    [0, true, true], // Nobody knows the other name.
  ];
  assert.deepEqual(seen, [expected, expected]);
});
