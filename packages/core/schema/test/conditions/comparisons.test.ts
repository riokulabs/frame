import assert from "node:assert/strict";
import { test } from "node:test";
import { holds, type Item, type Loaded, plainOf } from "@unpublished/conditions";
import { type ConditionRead, type Field, paramsOf, readCondition, readStored } from "@unpublished/schema";
import { modelOf, named, pluginWith } from "../merge/support/merge-files.ts";
import { access, app, faultsOf, files, filter, id, model, read, reread, stored } from "./support/desk.ts";

/** The surveys about a ticket have an amount too. */
const withFee = modelOf(files, [
  pluginWith("csat", {
    "schema/survey.json": named("csat.survey", [
      { id: "fld_about", name: "about", type: "relation", target: "ticket", onDelete: "cascade" },
      { id: "fld_fee", name: "fee", type: "money" },
    ]),
  }),
]);
const operators = [
  ...["isEmpty", "eq", "in", "lt", "lte", "gt", "gte", "contains", "startsWith"],
  ...["ieq", "icontains", "istartsWith"],
];
const equal = ["isEmpty", "eq", "in"];
const ordered = [...equal, "lt", "lte", "gt", "gte"];
const anId = "an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between";
const euros = { amount: "100", currency: "EUR" };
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
  ["cost", ["isEmpty", "lt", "lte", "gt", "gte"], euros, "100", "an object with amount and currency"],
  ["cost.currency", ["eq", "in"], "EUR", "eur", "three letters from A to Z"],
  ["visit", ["isEmpty", "lt", "lte", "gt", "gte"], `${day}T10:00:00.000Z`, day, "a time in UTC"],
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
const opposite = 'For the opposite, put the comparison in "not".';
const system = ["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"];
const partOf = (name: string) => {
  const [field, currency] = name.split(".");
  const part = system.includes(name) ? { system: name } : app(`fld_${field}`);
  return currency === undefined ? part : { currencyOf: part };
};
const given = (op: string, value: unknown) => (op === "isEmpty" ? {} : { value: op === "in" ? [value] : value });

test("RFC 21 rules 2, 4 and 5: each comparison with each type", () => {
  for (const [field, has, good, bad, expected] of fields) {
    for (const op of operators) {
      const outcome = read({ field, op, ...given(op, good) });
      if (!has.includes(op)) {
        assert.deepEqual(
          faultsOf(outcome),
          [["op", `Expected: one of these: ${has.map((one) => `"${one}"`).join(", ")}. ${opposite}`]],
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
        const isFound = empty?.[1]?.endsWith(' A field without a value is found with "isEmpty".');
        assert.equal(isFound, has.includes("isEmpty"), `${field} ${op}: null`);
      }
    }
  }
});

test("(S) S-021 a rule for access cannot compare a time with its zone, or list and single record could show two things", () => {
  const value = `${day}T10:00:00.000Z`;
  for (const op of ["lt", "lte", "gt", "gte"]) {
    assert.deepEqual(faultsOf(read({ field: "visit", op, value }, access)), [
      ["op", 'Expected: one of these: "isEmpty".'],
    ]);
  }
  // The night in which the clocks go back has 2:30 twice, and the one that they skip has it never.
  for (const [local, moment] of [
    ["2027-10-31T02:30:00", "2027-10-31T00:30:00.000Z"],
    ["2027-03-28T02:30:00", "2027-03-28T01:30:00.000Z"],
  ]) {
    const asked = { field: "visit", op: "gte", value: { local, zone: "Europe/Berlin" } };
    assert.deepEqual(stored(read(asked)), { field: app("fld_visit"), op: "gte", value: moment });
  }
});

test("RFC 21 rules 32 and 36: an amount names its currency, and both have their form", () => {
  const digits = "at most 15 digits before the point and 4 after it";
  const bad: [field: string, value: unknown, fault: string][] = [
    ["cost", { amount: "100" }, "currency: three letters from A to Z"],
    ["cost", { currency: "EUR" }, "amount: "],
    ["cost", { ...euros, secret: 1 }, "no other parts than amount and currency"],
    ["cost", { amount: "100", currency: "eur" }, "currency: three letters from A to Z"],
    ["cost", { amount: "100", currency: "EURO" }, "currency: three letters from A to Z"],
    ["cost", { amount: 100, currency: "EUR" }, "amount: "],
    ["cost", { amount: `1${"0".repeat(15)}`, currency: "EUR" }, digits],
    ["cost", { amount: "0.00001", currency: "EUR" }, digits],
    ["cost.currency", "EURO", "three letters from A to Z"],
    ["cost.currency", euros, "three letters from A to Z"],
    // Never a param, for whom all currencies would be the same (rule 36).
    ["cost.currency", { param: "word" }, "three letters from A to Z"],
  ];
  for (const [field, value, fault] of bad) {
    const [first, ...others] = faultsOf(read({ field, op: field === "cost" ? "lte" : "eq", value }, access));
    assert.deepEqual([first?.[0], others], ["value", []], fault);
    assert.ok(first?.[1]?.startsWith("Expected: ") && first[1].includes(fault), `${first?.[1]}`);
  }
  const most = { amount: `-${"9".repeat(15)}.9999`, currency: "KWD" };
  assert.deepEqual(stored(read({ field: "cost", op: "gte", value: most })), {
    ...{ field: app("fld_cost"), op: "gte", value: most },
  });
});

test("RFC 21 rule 37: every comparison of an amount is known as one, so that no other currency is let through", () => {
  const limited = { ...access, params: { limit: { type: "money", list: false } } } as const;
  const { params } = paramsOf(limited.params, "access", { limit: euros });
  const fits = (outcome: ConditionRead, ...fees: Item[]) => {
    assert.ok(outcome.ok, JSON.stringify(outcome));
    const survey = (fee: Item): Loaded => ({ value: () => fee, has: () => false });
    const has: Loaded["has"] = (_, condition) => fees.some((fee) => holds(condition, survey(fee), params));
    const plain = plainOf(outcome.checked, () => ({ and: [] }));
    return holds(plain, { value: () => null, has }, params);
  };
  const dollars = { amount: "5000", currency: "USD" };
  for (const op of ["lt", "lte", "gt", "gte"]) {
    for (const value of [{ param: "limit" }, euros]) {
      const every = { relation: "csat.survey.about", every: { field: "fee", op, value } };
      const first = readCondition(withFee, app("col_ticket"), every, limited);
      const again = readStored(withFee, app("col_ticket"), JSON.parse(JSON.stringify(stored(first))), limited);
      const fee = { amount: op.startsWith("l") ? "99" : "101", currency: "EUR" };
      for (const outcome of [first, again]) {
        assert.deepEqual(
          [fits(outcome, fee), fits(outcome, fee, dollars)],
          [true, false],
          `${op} ${JSON.stringify(value)}`,
        );
      }
    }
  }
  assert.deepEqual(faultsOf(read({ field: "cost", op: "lte", value: { param: "count" } }, access)), [
    ["value", 'Expected: a param of the type "money" that is one value.'],
  ]);
});

test("RFC 21 rule 36: a name with two meanings is refused, and the fault names both only for the collection asked", () => {
  const currency: Field = { owner: "cost", id: "fld_currency", name: "cost.currency", type: "text" } as Field;
  const added = {
    ...model,
    collections: model.collections.map((one) =>
      one.id === "col_ticket" ? { ...one, fields: [...one.fields, currency] } : one,
    ),
  };
  // Only one of the two has this comparison, and the fault does not depend on that.
  const asked = { field: "cost.currency", op: "contains", value: "EUR" };
  assert.deepEqual(faultsOf(read(asked, filter, added)), [
    [
      "field",
      'Expected: a name with one meaning. "cost.currency" is the currency of the field "cost", and also the field ' +
        '"cost.currency" of the plugin "cost". One of the two needs another name.',
    ],
  ]);
  const behind = readCondition(added, app("col_task"), { relation: "ticket", some: asked }, filter);
  assert.deepEqual(faultsOf(behind), [["some.field", "Expected: a name with one meaning."]]);
  // What is stored names one of them by its ID.
  for (const field of [{ currencyOf: app("fld_cost") }, { owner: "cost", id: "fld_currency" }]) {
    const op = "currencyOf" in field ? { op: "eq", value: "EUR" } : { op: "contains", value: "EUR" };
    assert.deepEqual(stored(reread({ field, ...op }, filter, added)), { field, ...op });
  }
});

test("RFC 28 rule 19: (S) no right depends on what counts as the same letter", () => {
  const has = operators.slice(0, 9).map((one) => `"${one}"`);
  for (const op of ["ieq", "icontains", "istartsWith"]) {
    for (const value of ["a", { param: "word" }]) {
      const fault = [["op", `Expected: one of these: ${has.join(", ")}.`]];
      assert.deepEqual(faultsOf(read({ field: "subject", op, value }, access)), fault, op);
      assert.deepEqual(faultsOf(reread({ field: app("fld_subject"), op, value }, access)), fault, op);
    }
  }
});

test("RFC 28 rule 20: a text of nothing but accents would stand in every text", () => {
  for (const value of ["\u0301", "\u0308\u0301", ""]) {
    for (const op of ["icontains", "istartsWith"]) {
      const [fault, ...others] = faultsOf(read({ field: "subject", op, value }));
      assert.deepEqual([fault?.[0], others], ["value", []], `${op} ${JSON.stringify(value)}`);
    }
    assert.equal(read({ field: "subject", op: "ieq", value }).ok, read({ field: "subject", op: "eq", value }).ok);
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
    ["op", `Expected: one of these: "isEmpty", "eq", "in". ${opposite}`],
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

test("a field for files cannot be compared, and one with several links only asked whether it is empty", () => {
  for (const op of operators) {
    const [fault, ...others] = faultsOf(read({ field: "photo", op, ...given(op, id) }));
    assert.deepEqual([fault?.[0], others], ["field", []], op);
    assert.ok(!fault?.[1]?.includes("photo"));
    const places = faultsOf(read({ field: "devices", op, ...given(op, id) })).map(([place]) => place);
    assert.deepEqual(places, op === "isEmpty" ? [] : ["op"], op);
  }
  for (const [collection, relation] of [
    ["col_ticket", "devices"],
    ["col_customer", "ticket.devices"],
  ] as const) {
    for (const word of ["some", "every", "none"]) {
      assert.ok(readCondition(model, app(collection), { relation, [word]: { and: [] } }, filter).ok, relation);
    }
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
