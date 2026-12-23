// The plain form (RFC 21 rules 20 to 22 and 25).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type CheckedCondition, type Kind, needsOf, plainOf } from "@unpublished/conditions";
import { blue, is, priority, team, title } from "./support/helpdesk.ts";

const kinds: readonly Kind[] = ["filter", "access"];
const plain = (kind: Kind, condition: CheckedCondition) => plainOf({ kind, condition });

test("RFC 21 rules 20 and 22: each comparison has its opposite, and for a filter an empty field fits it too", () => {
  for (const [op, opposite, value] of [
    ["eq", "ne", "a"],
    ["in", "notIn", ["a", "b"]],
    ["lt", "gte", "a"],
    ["lte", "gt", "a"],
    ["gt", "lte", "a"],
    ["gte", "lt", "a"],
    ["contains", "notContains", "a"],
    ["startsWith", "notStartsWith", "a"],
  ] as const) {
    const condition = is(title, "text", op, value);
    const turned = { field: title, op: opposite, form: "text", value };
    const isEmpty = { field: title, op: "isEmpty", form: "text" };
    assert.deepEqual(plain("access", { not: condition }), turned);
    assert.deepEqual(plain("filter", { not: condition }), { or: [turned, isEmpty] });
    for (const kind of kinds) {
      assert.deepEqual(plain(kind, condition), condition);
      assert.deepEqual(plain(kind, { not: { not: condition } }), condition);
    }
  }
  for (const kind of kinds) {
    assert.deepEqual(plain(kind, { not: is(title, "text", "isEmpty") }), {
      ...{ field: title, op: "isPresent", form: "text" },
    });
  }
});

test("RFC 21 rule 22: `not` goes inward through `and` and `or`", () => {
  const condition: CheckedCondition = {
    not: {
      and: [
        is(team, "id", "eq", { param: "myTeam" }),
        { or: [is(priority, "integer", "gt", 2), { not: is(title, "text", "startsWith", "VIP") }] },
        { or: [] },
      ],
    },
  };
  assert.deepEqual(plain("access", condition), {
    or: [
      { field: team, op: "ne", form: "id", value: { param: "myTeam" } },
      {
        and: [
          { field: priority, op: "lte", form: "integer", value: 2 },
          { field: title, op: "startsWith", form: "text", value: "VIP" },
        ],
      },
      { and: [] },
    ],
  });
});

test("RFC 21 rule 25: needsOf names each field once, also under `not` and one of the system", () => {
  const version = { system: "version" } as const;
  const condition: CheckedCondition = {
    or: [
      is(team, "id", "eq", blue),
      { not: { and: [is(version, "integer", "gt", 1), is(team, "id", "isEmpty")] } },
      { and: [is(priority, "integer", "lt", 3), is({ owner: "mail", id: "fld_team" }, "text", "eq", "x")] },
    ],
  };
  for (const kind of kinds) {
    assert.deepEqual(needsOf(plain(kind, condition)), {
      fields: [team, version, priority, { owner: "mail", id: "fld_team" }],
    });
  }
  assert.deepEqual(needsOf({ and: [] }), { fields: [] });
});

test("RFC 21: a condition about related records is refused, wherever it stands", () => {
  const all: CheckedCondition = { and: [] };
  const relation = {
    from: { collection: { owner: "app", id: "col_task" }, field: { owner: "app", id: "fld_ticket" } },
  };
  const collection = { owner: "app", id: "col_task" };
  for (const condition of [
    { relation, collection, some: all },
    { relation, collection, every: all },
    { relation, collection, none: all },
  ] satisfies CheckedCondition[]) {
    for (const kind of kinds) {
      assert.throws(() => plain(kind, condition), TypeError);
      assert.throws(() => plain(kind, { or: [all, { not: condition }] }), TypeError);
    }
  }
  // The link itself is compared for access, and for a filter it would tell of a hidden team.
  const link = { ...is(team, "id", "eq", blue), collection: { owner: "app", id: "col_team" } };
  assert.deepEqual(plain("access", link), is(team, "id", "eq", blue));
  assert.throws(() => plain("filter", link), TypeError);
  assert.throws(() => plain("filter", { not: link }), TypeError);
});
