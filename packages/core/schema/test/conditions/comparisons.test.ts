import assert from "node:assert/strict";
import { test } from "node:test";
import { readCondition } from "@unpublished/schema";
import { access, app, faultsOf, filter, id, model, read, stored } from "./support/desk.ts";

const operators = ["isEmpty", "eq", "in", "lt", "lte", "gt", "gte", "contains", "startsWith"];
const equal = ["isEmpty", "eq", "in"];
const ordered = [...equal, "lt", "lte", "gt", "gte"];
const anId = "an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between";
const [text, whole, day] = ["a text", "a whole number.", "2026-12-23"];

/** Each field with the comparisons it has, a value that fits, one that does not, and what is expected instead. */
const fields: [name: string, has: string[], good: unknown, bad: unknown, expected: string][] = [
  ["subject", operators, "a", "secret", "a text of at most 5 characters"],
  ["body", ["isEmpty", "contains", "startsWith"], "a", 7, text],
  ["size", ordered, 3, 6, "a whole number from 1 to 5"],
  ["number", ordered, 4711, "4711", whole],
  ["views", ordered, "9007199254740993", 7, ""],
  ["price", ordered, "12.5", "12.555", ""],
  ["score", ["isEmpty", "lt", "lte", "gt", "gte"], 0.5, Number.POSITIVE_INFINITY, ""],
  ["urgent", ["isEmpty", "eq"], true, "true", "true or false"],
  ["due", ordered, day, "2026-02-30", ""],
  ["at", ordered, "10:00:00", "24:00:00", ""],
  ["seen", ordered, `${day}T10:00:00Z`, day, ""],
  ["priority", equal, "low", "secret", 'one of these: "low", "high"'],
  ["cost", ["isEmpty"], 7, 7, ""],
  ["visit", ["isEmpty"], 7, 7, ""],
  ["shift", ["isEmpty"], 7, 7, ""],
  ["customer", equal, id, "secret", anId],
  ["assignee", equal, id, id.toUpperCase(), anId],
  ["id", equal, id, "secret", anId],
  ["createdBy", equal, id, "secret", anId],
  ["updatedBy", equal, id, "secret", anId],
  ["version", ordered, 1, 1.5, whole],
  ["createdAt", ordered, `${day}T10:00:00.000Z`, day, ""],
  ["updatedAt", ordered, `${day}T10:00:00.000Z`, day, ""],
];
const system = ["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"];
const partOf = (name: string) => (system.includes(name) ? { system: name } : app(`fld_${name}`));
const given = (op: string, value: unknown) => (op === "isEmpty" ? {} : { value: op === "in" ? [value] : value });

test("RFC 21 rules 2, 4 and 5: each comparison with each type", () => {
  for (const [field, has, good, bad, expected] of fields) {
    for (const op of operators) {
      const outcome = read({ field, op, ...given(op, good) });
      if (!has.includes(op)) {
        assert.deepEqual(
          faultsOf(outcome),
          [["op", `Expected: one of these: ${has.map((one) => `"${one}"`).join(", ")}.`]],
          `${field} ${op}`,
        );
        continue;
      }
      assert.deepEqual(stored(outcome), { field: partOf(field), op, ...given(op, good) }, `${field} ${op}`);
      if (op !== "isEmpty") {
        const place = op === "in" ? "value[0]" : "value";
        const [fault, ...others] = faultsOf(read({ field, op, ...given(op, bad) }));
        assert.deepEqual([fault?.[0], others], [place, []], `${field} ${op}`);
        assert.ok(fault?.[1]?.startsWith(`Expected: ${expected}`), `${field} ${op}: ${fault?.[1]}`);
        const [empty] = faultsOf(read({ field, op, ...given(op, null) }));
        assert.ok(empty?.[1]?.endsWith(' A field without a value is found with "isEmpty".'), `${field} ${op}: null`);
      }
    }
  }
});

test("RFC 21 rule 6: a state is given by its name, and stored by its ID", () => {
  assert.deepEqual(stored(read({ field: "status", op: "in", value: ["open", "closed"] })), {
    field: app("fld_status"),
    op: "in",
    value: ["st_open", "st_done"],
  });
  for (const value of ["st_open", "Open", 7, ["open"]]) {
    assert.deepEqual(faultsOf(read({ field: "status", op: "eq", value })), [
      ["value", 'Expected: one of these: "open", "closed".'],
    ]);
  }
  assert.deepEqual(faultsOf(read({ field: "status", op: "lt", value: "open" })), [
    ["op", 'Expected: one of these: "isEmpty", "eq", "in".'],
  ]);
});

test("RFC 21 rule 5: a text comes in the form NFC, and U+0000 is refused", () => {
  assert.deepEqual(stored(read({ field: "subject", op: "eq", value: "e\u0301" })), {
    field: app("fld_subject"),
    op: "eq",
    value: "\u00e9",
  });
  for (const field of ["subject", "body"]) {
    assert.deepEqual(faultsOf(read({ field, op: "contains", value: "a\u0000" })), [
      ["value", "Expected: a text without the character U+0000."],
    ]);
  }
});

test("RFC 21: files and a relation to several records are no field and no relation yet, also from the other side", () => {
  for (const field of ["photo", "devices"]) {
    for (const op of operators) {
      const [fault, ...others] = faultsOf(read({ field, op, ...given(op, id) }));
      assert.deepEqual([fault?.[0], others], ["field", []], `${field} ${op}`);
      assert.ok(!fault?.[1]?.includes(field));
    }
  }
  for (const [collection, relation] of [
    ["col_ticket", "devices"],
    ["col_customer", "ticket.devices"],
  ] as const) {
    const outcome = readCondition(model, app(collection), { relation, some: { and: [] } }, filter);
    assert.deepEqual(
      faultsOf(outcome).map(([place]) => place),
      ["relation"],
      relation,
    );
  }
});

test("RFC 21 rule 7: a param stands for a value of its own type", () => {
  const good: [string, string, string][] = [
    ["assignee", "eq", "me"],
    ["createdBy", "eq", "me"],
    ["customer", "eq", "client"],
    ["number", "gt", "count"],
    ["id", "in", "teams"],
    ["subject", "startsWith", "word"],
  ];
  for (const [field, op, param] of good) {
    const outcome = read({ field, op, value: { param } }, access);
    assert.deepEqual(stored(outcome), { field: partOf(field), op, value: { param } });
  }
  const one = (type: string) => `Expected: a param of the type "${type}" that is one value.`;
  const bad: [field: string, op: string, value: unknown, fault: string][] = [
    ["assignee", "eq", { param: "nobody" }, one("id")],
    ["assignee", "eq", { param: "toString" }, one("id")],
    ["assignee", "eq", { param: 7 }, one("id")],
    ["assignee", "eq", { param: "teams" }, one("id")],
    ["assignee", "in", { param: "me" }, 'Expected: a param of the type "id" that is a list.'],
    ["subject", "eq", { param: "me" }, one("string")],
    ["body", "contains", { param: "word" }, one("text")],
    ["priority", "eq", { param: "flag" }, 'Expected: one of these: "low", "high".'],
    ["status", "eq", { param: "step" }, 'Expected: one of these: "open", "closed".'],
    ["status", "in", { param: "step" }, "Expected: a list of values."],
    ["subject", "eq", { param: "word", or: "a" }, "Expected: a text."],
  ];
  for (const [field, op, value, fault] of bad) {
    assert.deepEqual(faultsOf(read({ field, op, value }, access)), [["value", fault]], `${field} ${op}`);
  }
  assert.deepEqual(faultsOf(read({ field: "subject", op: "eq", value: { param: "word" } }, filter)), [
    ["value", "Expected: a text."],
  ]);
  // Inside a list, a param is no value.
  assert.deepEqual(faultsOf(read({ field: "subject", op: "in", value: [{ param: "word" }] }, access)), [
    ["value[0]", "Expected: a text."],
  ]);
});
