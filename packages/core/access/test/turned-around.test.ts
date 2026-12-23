// A restriction in which `isReadable()` is turned around would show more to somebody who may read less, so it is refused
// (RFC 22 rule 14, RFC 38 rule 20).
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineAttribute, defineRestriction, defineRole, related } from "@unpublished/contracts";
import { ids, problemsOf } from "./support/desk.ts";
import { accessIn, checkIn, type Given, readable, type World } from "./support/world.ts";

type Asked = (given: Given) => unknown;
const restrict = (right: string, must: Asked) => defineRestriction(right, { must, message: "no" } as never);
const attribute = (name: string, from: string, where: Asked) => defineAttribute(name, { from, where } as never);
const refused = (at: string) => ({
  code: "access.invalid_rule",
  message: "Here `isReadable()` is turned around, so somebody who may read less would get more.",
  where: [`access/${at}: must`],
  fix: "take away the `not`, `none` or `notIn` around it. It counts too if the `isReadable()` stands in an attribute.",
});

/** Tickets of a customer that whoever asks may read, and the other way round. */
const attributes = {
  "a.ts straight": attribute("straight", "ticket", ({ record }) => record.customer.isReadable()),
  "a.ts turned": attribute("turned", "ticket", ({ record }) => record.customer.isReadable().not()),
};
const problems = (right: string, asked: Asked) =>
  problemsOf(checkIn({ ...attributes, "b.ts rule": restrict(right, asked) }));

const ofMessages: [name: string, isRefused: boolean, asked: Asked][] = [
  ["straight", false, ({ record }) => record.ticket.isReadable()],
  ["not", true, ({ record }) => record.ticket.isReadable().not()],
  ["not, twice", false, ({ record }) => record.ticket.isReadable().not().not()],
  ["not, three times", true, ({ record }) => record.ticket.isReadable().not().not().not()],
  ["not, inside and", true, ({ record }) => record.title.eq("a").and(record.ticket.isReadable().not())],
  ["not, inside or", true, ({ record }) => record.title.eq("a").or(record.ticket.isReadable().not())],
  ["not, first in and", true, ({ record }) => record.ticket.isReadable().not().and(record.title.eq("a"))],
  ["not, first in or", true, ({ record }) => record.ticket.isReadable().not().or(record.title.eq("a"))],
  ["and, inside not", true, ({ record }) => record.title.eq("a").and(record.ticket.isReadable()).not()],
  ["or, inside not", true, ({ record }) => record.title.eq("a").or(record.ticket.isReadable()).not()],
  ["not around something else", false, ({ record }) => record.title.eq("a").not().and(record.ticket.isReadable())],
  ["attribute, in", false, ({ record, principal }) => record.ticket.in(principal.straight)],
  ["attribute, notIn", true, ({ record, principal }) => record.ticket.notIn(principal.straight)],
  ["attribute, in and not", true, ({ record, principal }) => record.ticket.in(principal.straight).not()],
  ["turned attribute, in", true, ({ record, principal }) => record.ticket.in(principal.turned)],
  ["turned attribute, notIn", false, ({ record, principal }) => record.ticket.notIn(principal.turned)],
];
const ofTickets: typeof ofMessages = [
  ...(["some", "every"] as const).flatMap((word): typeof ofMessages => [
    [word, false, ({ record }) => related(record, "message.ticket")[word]((one) => one.ticket.isReadable())],
    [
      `${word}, with not inside`,
      true,
      ({ record }) => related(record, "message.ticket")[word]((one) => one.ticket.isReadable().not()),
    ],
    [
      `not around ${word}`,
      true,
      ({ record }) =>
        related(record, "message.ticket")
          [word]((one) => one.ticket.isReadable())
          .not(),
    ],
  ]),
  ["none", true, ({ record }) => related(record, "message.ticket").none((one) => one.ticket.isReadable())],
  [
    "none, with not inside",
    false,
    ({ record }) => related(record, "message.ticket").none((one) => one.ticket.isReadable().not()),
  ],
  [
    "not around none",
    false,
    ({ record }) =>
      related(record, "message.ticket")
        .none((one) => one.ticket.isReadable())
        .not(),
  ],
];

test("RFC 22 rule 14: a restriction is refused when the number of `not` and `none` is odd", () => {
  for (const [right, cases] of [
    ["message.read", ofMessages],
    // Not for reading a ticket: that would follow itself in a circle.
    ["ticket.update", ofTickets],
  ] as const) {
    for (const [name, isRefused, asked] of cases) {
      assert.deepEqual(problems(right, asked), isRefused ? [refused("b.ts: rule")] : [], name);
    }
  }
});

test("RFC 22 rule 14: a grant may have it turned around, before a change and after it", () => {
  const hidden = ({ record }: Given) => record.ticket.isReadable().not();
  const grants = [allow("message.update", { where: hidden, check: hidden } as never)];
  assert.deepEqual(problemsOf(checkIn({ "a.ts agent": defineRole("agent", { grants }) })), []);
});

test("RFC 22 rule 14: whoever may read less never gets more, and the text says how to repair it", () => {
  const roles = {
    "a.ts lead": defineRole("lead", { grants: [allow("message.read"), allow("ticket.read")] }),
    "a.ts helper": defineRole("helper", { grants: [allow("message.read")] }),
  };
  const values = (asked: Asked) => ({ ...roles, "b.ts onlyHidden": restrict("message.read", asked) });
  assert.deepEqual(problemsOf(checkIn(values(({ record }) => record.ticket.isReadable().not()))), [
    refused("b.ts: onlyHidden"),
  ]);
  const ticket = "0197f0c2-0000-7000-8000-000000000011";
  const world: World = { ticket: [{ id: ticket, title: "a" }], message: [{ id: ids.red, title: "b", ticket }] };
  const access = accessIn(values(({ record }) => record.ticket.isReadable()));
  const messagesOf = (role: string) =>
    readable(access, [{ kind: "member", member: ids.ana, roles: [role] }], world, "message");
  assert.deepEqual([messagesOf("lead"), messagesOf("helper")], [["b"], []]);
});

test("RFC 22 rule 14: each such restriction is told, and one in a circle is told about the circle too", () => {
  const turned = ({ record }: Given) => record.ticket.isReadable().not();
  const two = { "b.ts one": restrict("message.read", turned), "c.ts two": restrict("message.update", turned) };
  assert.deepEqual(problemsOf(checkIn(two)), [refused("b.ts: one"), refused("c.ts: two")]);
  const circle = restrict("ticket.read", ({ record }) =>
    related(record, "message.ticket").none((one) => one.ticket.isReadable()),
  );
  assert.deepEqual(problemsOf(checkIn({ "b.ts circle": circle })), [
    refused("b.ts: circle"),
    {
      code: "access.invalid_rule",
      message: "These rules follow each other in a circle with `isReadable()`: ticket.read.",
      where: ["access/b.ts: circle: must"],
      fix: "write out the condition of one of them in place of its `isReadable()`.",
    },
  ]);
});
