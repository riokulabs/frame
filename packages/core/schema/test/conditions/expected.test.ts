// What a refused condition says would have been right, as a person reads it (RFC 21 rule 10).
import assert from "node:assert/strict";
import { test } from "node:test";
import { readCondition } from "@unpublished/schema";
import { access, faultsOf, filter, model, read } from "./support/desk.ts";

const allForms =
  'Expected: an object with only "and", "or" or "not", with "field", "op" and "value" (no "value" for "isEmpty"), ' +
  'or with "relation" and one of "some", "every" and "none".';
const parts = 'A comparison has "field", "op" and "value".';
const opposite = 'For the opposite, put the comparison in "not".';

test("RFC 21 rules 1 and 10: a wrong form says what is missing or too much, for a question and for an access rule", () => {
  const relation = 'Expected: "relation" with one of "some", "every" and "none".';
  const oneWord = 'Expected: only one of "and", "or" and "not". Put one inside the other.';
  const cases: [input: unknown, message: string][] = [
    [{ field: "urgent", value: true }, `"op" is missing. ${parts}`],
    [{ field: "urgent", operator: "eq", value: true }, `"op" is missing. ${parts}`],
    [{ field: "urgent", op: "eq" }, `"value" is missing. ${parts}`],
    [{ field: "urgent" }, `"op" and "value" are missing. ${parts}`],
    [{ op: "isEmpty" }, '"field" is missing. A comparison with "isEmpty" has "field" and "op".'],
    [{ field: "urgent", op: "eq", value: true, not: undefined, x: 1 }, 'Expected: only "field", "op" and "value".'],
    [{ field: "urgent", op: "isEmpty", x: 1 }, 'Expected: only "field" and "op".'],
    [{ field: "urgent", op: "isEmpty", value: false }, `"isEmpty" has no "value". ${opposite}`],
    [{ relation: "customer" }, relation],
    [{ relation: "task.ticket", some: { and: [] }, none: { and: [] } }, relation],
    [{ and: [], or: [] }, oneWord],
    [{ and: [], x: 1 }, allForms],
    [{ AND: [] }, allForms],
    [{ status: "open" }, allForms],
    [null, allForms],
  ];
  for (const [input, message] of cases) {
    for (const options of [filter, access]) {
      assert.deepEqual(faultsOf(read(input, options)), [["", message]]);
    }
  }
});

const slips = [
  { field: "urgent", op: "ne", value: true },
  { field: "customer.title", op: "eq", value: "a" },
  { relation: "secret", some: { and: [] } },
];
const messages = (options: typeof filter) => slips.map((input) => faultsOf(read(input, options))[0]?.[1]);

test("RFC 21 rule 10: a filter says how to write the opposite, a related field and a relation from elsewhere", () => {
  assert.deepEqual(messages(filter), [
    `Expected: one of these: "isEmpty", "eq". ${opposite}`,
    'Expected: a field of this collection. For a related record, write { "relation": "customer", "some": \u2026 }.',
    'Expected: one of these: "customer", "assignee". One that leads here from another collection is written as the ' +
      "name of that collection, a dot and its field.",
  ]);
  // Only its own relations: that others lead here is not told.
  for (const field of ["task.ticket.done", "customers.title", "devices.title"]) {
    const [fault] = faultsOf(read({ field, op: "isEmpty" }));
    assert.match(String(fault?.[1]), /^Expected: one of these: "subject"/);
  }
});

test("RFC 21 rule 10: an access rule is written as a function, so it keeps the plain texts and all relations", () => {
  const [op, field, relation] = messages(access);
  assert.equal(op, 'Expected: one of these: "isEmpty", "eq".');
  assert.match(String(field), /^Expected: one of these: "subject".* and 5 more\.$/);
  assert.equal(relation, 'Expected: one of these: "customer", "assignee", "csat.survey.about", "task.ticket".');
});

test("RFC 21 rule 10: behind a relation, no text gives a name", () => {
  const texts = slips.slice(1).map((some) => faultsOf(read({ relation: "task.ticket", some }))[0]?.[1]);
  assert.deepEqual(texts, [
    "Expected: a field of the related collection.",
    "Expected: a relation of the related collection.",
  ]);
});

test("RFC 21 rule 10: with isRelated, no fault names what the collection has", () => {
  const wrong: [input: unknown, fault: string[]][] = [
    [{ field: "zz", op: "isEmpty" }, ["field", "Expected: a field of the related collection."]],
    [{ relation: "zz", some: { and: [] } }, ["relation", "Expected: a relation of the related collection."]],
    [{ field: "status", op: "eq", value: "zz" }, ["value", "Expected: a state of this field."]],
    [{ field: "priority", op: "eq", value: "zz" }, ["value", "Expected: one of the options."]],
  ];
  for (const [input, fault] of wrong) {
    assert.deepEqual(faultsOf(read(input, { ...filter, isRelated: true })), [fault]);
  }
});

test("RFC 21 rule 10: a collection without a relation of its own says so, and no list is empty", () => {
  const input = { relation: "secret", some: { and: [] } };
  const member = { owner: "core", id: "col_member" };
  const elsewhere = "is written as the name of that collection, a dot and its field.";
  assert.deepEqual(faultsOf(readCondition(model, member, input, filter)), [
    [
      "relation",
      `Expected: a relation. This collection has none of its own, and one that leads here from another ${elsewhere}`,
    ],
  ]);
});
