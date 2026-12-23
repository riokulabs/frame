import assert from "node:assert/strict";
import { test } from "node:test";
import { checkedParams, type Kind } from "@unpublished/conditions";
import { type ConditionOptions, paramsOf } from "@unpublished/schema";
import { id } from "./support/desk.ts";

type Known = NonNullable<ConditionOptions["params"]>;
const outcomeOf = (known: Known, values: Record<string, unknown>, kind: Kind = "access") => {
  const { params, refused } = paramsOf(known, kind, values);
  return [{ ...params[checkedParams] }, refused];
};
const nines = "9".repeat(38);

test("RFC 21 rule 20: a param with a value of its type has it, and any other has none and is named", () => {
  const types: [type: Known[string]["type"], good: unknown[], bad: unknown[]][] = [
    ["string", ["", "a".repeat(512)], ["a".repeat(513), "a\u0000", 7]],
    ["text", ["a".repeat(513)], ["a\u0000", 7]],
    ["integer", [-5, Number.MAX_SAFE_INTEGER], [1.5, "1", 2 ** 53]],
    ["number", [4711], ["4711"]],
    ["bigint", ["9223372036854775807"], ["9223372036854775808", 1]],
    // 38 digits in all, wherever the point stands. A lone 0 before it counts as none.
    [
      "decimal",
      ["12.5", "0", "-12.50", nines, `-${nines}`, `0.${nines}`, `9.${nines.slice(1)}`],
      [`9${nines}`, `0.${nines}9`, `9.${nines}`, "012", "-0", 12.5],
    ],
    ["float", [0.5], [Number.NaN, "0.5"]],
    ["boolean", [false, true], ["true", 0]],
    ["date", ["2026-12-23"], ["2026-02-30"]],
    ["time", ["10:00:00"], ["24:00:00"]],
    ["datetime", ["2026-12-23T10:00:00Z"], ["2026-12-23"]],
    ["id", [id], [id.toUpperCase(), ""]],
    ["relation", [id], ["secret"]],
    ["money", [{ amount: "12.5", currency: "EUR" }], ["12.5", { amount: "12.5" }, { amount: "12.5", currency: "eur" }]],
    // No condition has a param of these types.
    ["enum", [], ["low"]],
    ["state", [], ["open"]],
    ["file", [], [id]],
  ];
  for (const [type, good, bad] of types) {
    for (const value of good) {
      assert.deepEqual(
        outcomeOf({ it: { type, list: false } }, { it: value }),
        [{ it: value }, []],
        `${type} ${value}`,
      );
      assert.deepEqual(outcomeOf({ it: { type, list: true } }, { it: [value] }), [{ it: [value] }, []]);
    }
    for (const value of [...bad, null, [], ...good.map((one) => [one])]) {
      assert.deepEqual(outcomeOf({ it: { type, list: false } }, { it: value }), [{}, ["it"]], `${type} ${value}`);
    }
    for (const value of [...bad.map((one) => [...good, one]), [null], null, {}, ...good]) {
      assert.deepEqual(outcomeOf({ it: { type, list: true } }, { it: value }), [{}, ["it"]], `${type} [${value}]`);
    }
  }
});

test("RFC 21 rule 20: an empty list is a value, and one that is too long is none", () => {
  const known: Known = { teams: { type: "id", list: true } };
  const ids = (length: number) => Array.from({ length }, () => id);
  assert.deepEqual(outcomeOf(known, { teams: [] }), [{ teams: [] }, []]);
  for (const [kind, longest] of [
    ["access", 500],
    ["filter", 1000],
  ] as const) {
    assert.deepEqual(outcomeOf(known, { teams: ids(longest) }, kind), [{ teams: ids(longest) }, []]);
    assert.deepEqual(outcomeOf(known, { teams: ids(longest + 1) }, kind), [{}, ["teams"]]);
  }
});

test("RFC 21 rule 20: one that nobody declared is refused, and one that is missing is not named", () => {
  const known: Known = { me: { type: "id", list: false }, word: { type: "string", list: false } };
  const values = JSON.parse(`{ "me": "${id}", "nobody": 1, "constructor": "a", "__proto__": "a" }`);
  assert.deepEqual(outcomeOf(known, { ...values, word: undefined }), [
    { me: id },
    ["nobody", "constructor", "__proto__"],
  ]);
  assert.deepEqual(paramsOf(undefined, "access", { me: id }).refused, ["me"]);
});

test("RFC 21 rule 20: values are copies, and a text comes in the form NFC", () => {
  const known: Known = { words: { type: "string", list: true } };
  const words = ["e\u0301"];
  const { params } = paramsOf(known, "access", { words });
  words.push("later");
  assert.deepEqual(params[checkedParams].words, ["\u00e9"]);
});
