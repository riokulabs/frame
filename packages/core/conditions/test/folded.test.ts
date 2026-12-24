// Comparisons for which capital letters and accents do not count (RFC 28 rules 18 to 20).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type FoldedOperator, holds, plainOf } from "@unpublished/conditions";
import { all, is, recordWith, title } from "./support/helpdesk.ts";

/** The answers of a filter and of its `not`. */
const answers = (op: FoldedOperator, value: string, text: string | null) => {
  const condition = is(title, "text", op, value);
  return [condition, { not: condition }].map((one) =>
    holds(plainOf({ kind: "filter", condition: one }, all), recordWith({ fld_title: text })),
  );
};

test("RFC 28 rule 18: both sides are folded, and then compared", () => {
  const cases: [op: FoldedOperator, value: string, text: string | null, expected: boolean][] = [
    ["ieq", "muller", "M\u00fcller", true],
    ["ieq", "M\u00dcLLER", "muller", true],
    ["ieq", "mu\u0308ller", "MULLER", true],
    ["ieq", "muller", "M\u00fcllers", false],
    // These are letters of their own (rule 1).
    ["ieq", "strasse", "Stra\u00dfe", false],
    ["ieq", "istanbul", "\u0130stanbul", true],
    ["icontains", "ULL", "M\u00fcller", true],
    ["icontains", "0%", "1000", false],
    ["istartsWith", "mu", "M\u00fcller", true],
    ["istartsWith", "ull", "M\u00fcller", false],
    ["ieq", "muller", null, false],
    ["icontains", "a", "", false],
  ];
  for (const [op, value, text, expected] of cases) {
    assert.deepEqual(answers(op, value, text), [expected, !expected], `${text} ${op} ${value}`);
  }
});

test("RFC 28 rules 16 and 18: the plain form has the folded value, and asks the folded form whether it is empty", () => {
  const about = { field: title, form: "text", folded: true };
  for (const [op, exact, opposite] of [
    ["ieq", "eq", "ne"],
    ["icontains", "contains", "notContains"],
    ["istartsWith", "startsWith", "notStartsWith"],
  ] as const) {
    const condition = is(title, "text", op, "M\u00fc");
    assert.deepEqual(plainOf({ kind: "filter", condition }, all), { ...about, op: exact, value: "mu" });
    assert.deepEqual(plainOf({ kind: "filter", condition: { not: condition } }, all), {
      or: [
        { ...about, op: opposite, value: "mu" },
        { ...about, op: "isEmpty" },
      ],
    });
    // Rule 19, also for one that nobody checked.
    assert.throws(() => plainOf({ kind: "access", condition }, all), TypeError);
  }
});
