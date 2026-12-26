// What `defineRole`, `defineRestriction`, `defineAttribute`, `allow` and `except` give back (RFC 22).
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import {
  allow,
  defineAttribute,
  defineRestriction,
  defineRole,
  except,
  field,
  type RuleFunction,
  readRule,
  related,
} from "@unpublished/contracts";
import { agent, leadsOnly, teams } from "./support/support.ts";

/** The same with the condition of each function in its place. */
const readAll = (value: unknown): unknown => {
  if (typeof value === "function") {
    const { condition, unused, repeated, foreign } = readRule(value as RuleFunction);
    assert.deepEqual([unused, repeated, foreign], [[], [], []]);
    return condition;
  }
  if (Array.isArray(value)) {
    return value.map(readAll);
  }
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, readAll(one)]))
    : value;
};

test("RFC 22, the example: each rule, with its condition as RFC 21 writes it", () => {
  const inMyTeams = { field: "team", op: "in", value: { attribute: "teams" } };
  assert.deepEqual(readAll(teams), {
    kind: "attribute",
    name: "teams",
    written: {
      from: "team",
      where: { relation: "seat.team", some: { field: "member", op: "eq", value: { param: "member" } } },
    },
  });
  assert.deepEqual(readAll(agent), {
    kind: "role",
    name: "agent",
    written: {
      grants: [
        { right: "ticket.read", written: { where: inMyTeams, fields: { except: ["billingNotes"] } } },
        { right: "ticket.update", written: { where: inMyTeams, fields: { except: ["billingNotes"] } } },
        { right: "message.read", written: { where: { readable: "ticket" } } },
      ],
    },
  });
  assert.deepEqual(readAll(leadsOnly), {
    kind: "restriction",
    right: "ticket.read",
    written: {
      must: {
        or: [
          { field: "confidential", op: "eq", value: false },
          { field: "lead", op: "eq", value: { param: "member" } },
        ],
      },
      message: "Only the lead of a confidential ticket can see it",
    },
  });
});

/** What it is made of, without running a getter. */
const partsOf = (value: unknown) =>
  typeof value === "object" && value !== null ? Object.getOwnPropertyDescriptors(value) : value;

test("RFC 22: nothing is checked, nothing throws, and what is wrong stays there to be found", () => {
  const throwing = Object.defineProperty({}, "where", {
    enumerable: true,
    get: () => assert.fail("a getter was run"),
  });
  const given = [null, undefined, 1, "a", [], { were: 1 }, { where: undefined }, { right: "x", kind: "y" }, throwing];
  for (const wrong of given) {
    const any = wrong as never;
    const results = [
      [defineRole(any, any), { kind: "role", name: wrong }],
      [defineAttribute(any, any), { kind: "attribute", name: wrong }],
      [defineRestriction(any, any), { kind: "restriction", right: wrong }],
      [allow(any, any), { right: wrong }],
    ] as const;
    for (const [result, own] of results) {
      const { written, ...others } = result as { written: unknown };
      // No key of it is lost, and none takes the place of one of ours.
      assert.deepEqual(partsOf(written), partsOf(wrong));
      assert.ok(
        Object.keys(others).every((key) =>
          isDeepStrictEqual(partsOf(others[key as never]), partsOf(own[key as never])),
        ),
      );
      assert.deepEqual(Object.keys(others), Object.keys(own));
    }
    assert.equal((except(any) as { except: unknown[] }).except[0], wrong);
  }
});

test("RFC 22 rule 6: a grant without a rule differs from one whose rule is undefined", () => {
  assert.deepEqual(allow("ticket.read"), { right: "ticket.read" });
  assert.deepEqual(Object.keys(allow("ticket.read", undefined as never)), ["right", "written"]);
  const nothing = [defineRole, defineAttribute, defineRestriction, allow, except].map((make) =>
    (make as () => object)(),
  );
  assert.deepEqual(nothing, [
    { kind: "role", name: undefined, written: undefined },
    { kind: "attribute", name: undefined, written: undefined },
    { kind: "restriction", right: undefined, written: undefined },
    { right: undefined },
    { except: [] },
  ]);
});

test("RFC 22 rule 8: except keeps its own list of names", () => {
  const names = ["a", "b"];
  const fields = except(...names);
  names.push("c");
  assert.deepEqual(fields, { except: ["a", "b"] });
});

test("(S) whoever changes afterwards what they gave changes no grant, role, restriction or attribute", () => {
  const where: RuleFunction = ({ record }) => record.id.isSet();
  const rights = ["time.read"];
  const [names, hidden] = [["title"], ["notes"]];
  const rule: { where?: RuleFunction; fields: string[] } = { where, fields: names };
  const grants = [allow(rights, rule), allow("time.read", { fields: { except: hidden } })];
  const limit = { must: where, message: "No." };
  const mine = { from: "team", where };
  const made = [
    defineRole("worker", { grants }),
    defineRestriction("time.read", limit),
    defineAttribute("teams", mine),
  ];

  rights.push("time.delete");
  names.push("price");
  hidden.pop();
  delete rule.where;
  grants.push(allow("invoice.read"));
  Object.assign(limit, { must: undefined, message: "Yes." });
  Object.assign(mine, { from: "member" });
  assert.deepEqual(
    made.map(({ written }) => written),
    [
      {
        grants: [
          { right: ["time.read"], written: { where, fields: ["title"] } },
          { right: "time.read", written: { fields: { except: ["notes"] } } },
        ],
      },
      { must: where, message: "No." },
      { from: "team", where },
    ],
  );
  const endless: Record<string, unknown> = {};
  endless["grants"] = [endless];
  assert.doesNotThrow(() => defineRole("endless", endless as never));
});

test("RFC 22 rule 11: related and field of something else throw nothing, and make no condition of the call", () => {
  for (const wrong of [null, undefined, 1, "record", {}]) {
    const any = wrong as never;
    const isOpen = { field: "status", op: "eq", value: "open" };
    const read = readRule(() => field(any, "status").eq("open"));
    assert.deepEqual([read.condition, read.foreign], [undefined, [isOpen]]);
    const about = readRule(() => related(any, "task.ticket").some((task) => task.status.eq("open")));
    assert.deepEqual([about.condition, about.foreign], [undefined, [{ relation: "task.ticket", some: isOpen }]]);
  }
});
