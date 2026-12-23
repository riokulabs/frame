// Answering a condition in memory, by hand (RFC 21 rules 12 to 15, 18, 19, 21 and 26).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CheckedCondition,
  checkedParams,
  holds,
  type Item,
  type Kind,
  type Operator,
  type Params,
  type Plain,
  plainOf,
} from "@unpublished/conditions";
import type { Form } from "@unpublished/contracts";
import { all, blue, is, priority, recordWith, red, team, title } from "./support/helpdesk.ts";

type Values = Readonly<Record<string, Item | null>>;
const fits = (kind: Kind, condition: CheckedCondition, values: Values, params?: Params) =>
  holds(plainOf({ kind, condition }, all), recordWith(values), params);

/** The answers for a filter and its `not`, and for access and its `not`. */
const answers = (condition: CheckedCondition, values: Values, params?: Params) =>
  (["filter", "access"] as const).flatMap((kind) => [
    fits(kind, condition, values, params),
    fits(kind, { not: condition }, values, params),
  ]);
const yes = [true, false, true, false];
const no = [false, true, false, true];
/** A gap: a filter counts it as different, and access opens nothing. */
const unknown = [false, true, false, false];

test("RFC 21, the example: a ticket without a team is not in Blue for a filter, and for access nobody knows", () => {
  const inBlue = is(team, "id", "eq", blue);
  assert.deepEqual(answers(inBlue, { fld_team: null }), unknown);
  assert.deepEqual(answers(inBlue, { fld_team: blue }), yes);
  assert.deepEqual(answers(inBlue, { fld_team: red }), no);
});

test("RFC 21 rule 15: what is certain without the empty field counts", () => {
  const both = { and: [is(team, "id", "eq", blue), is(priority, "integer", "eq", 3)] };
  assert.deepEqual(answers(both, { fld_team: null, fld_priority: 1 }), no);
  assert.deepEqual(answers(both, { fld_team: null, fld_priority: 3 }), unknown);
  const one = { or: both.and };
  assert.deepEqual(answers(one, { fld_team: null, fld_priority: 3 }), yes);
  assert.deepEqual(answers(one, { fld_team: null, fld_priority: 1 }), unknown);
});

test("RFC 21 rules 12, 18 and 19: values are compared exactly, and in one form", () => {
  const long = "123456789012345678901234567.89";
  const cases: [form: Form, value: Item, op: Operator, other: Item, expected: boolean][] = [
    ["text", "", "eq", "", true],
    ["text", "a", "eq", "a ", false],
    ["text", "a", "lt", "a ", true],
    // By the halves of a character, the emoji would come first.
    ["text", "\u{1f600}", "gt", "\uff5e", true],
    ["text", "\uff5e", "lt", "\u{1f600}", true],
    ["text", "\u{1f600}", "lt", "\u{1f601}", true],
    ["text", "B", "lt", "a", true],
    ["text", "100%", "contains", "0%", true],
    ["text", "1000", "contains", "0%", false],
    ["text", "a_b", "contains", "a_", true],
    ["text", "acb", "contains", "a_", false],
    ["text", "a\\b", "contains", "\\", true],
    ["text", "a_b", "startsWith", "a_", true],
    ["text", "acb", "startsWith", "a_", false],
    ["text", "xa_b", "startsWith", "a_", false],
    ["text", "100%", "startsWith", "%", false],
    ["text", "\\b", "startsWith", "\\", true],
    ["decimal", `${long}1`, "eq", `${long}2`, false],
    ["decimal", `${long}1`, "lt", `${long}2`, true],
    ["decimal", "9", "lt", "10", true],
    ["decimal", "-9", "gt", "-10", true],
    ["decimal", "-0.5", "lt", "0.25", true],
    ["decimal", "12.5", "eq", "12.50", true],
    ["decimal", "12.05", "lt", "12.5", true],
    ["bigint", "9", "lt", "10", true],
    ["bigint", "-9", "gt", "-10", true],
    ["bigint", "9007199254740993", "gt", "9007199254740992", true],
    ["datetime", "2026-12-22T10:00:00Z", "eq", "2026-12-22T10:00:00.000Z", true],
    ["datetime", "2026-12-22T10:00:00.5Z", "eq", "2026-12-22T10:00:00.500Z", true],
    ["datetime", "2026-12-22T10:00:00Z", "lt", "2026-12-22T10:00:00.001Z", true],
    ["integer", 0, "eq", -0, true],
    ["float", -0, "lt", 0, false],
    ["integer", 9, "lt", 10, true],
    ["boolean", false, "eq", false, true],
    ["boolean", false, "eq", true, false],
  ];
  for (const [form, value, op, other, expected] of cases) {
    assert.deepEqual(
      answers(is(title, form, op, other), { fld_title: value }),
      expected ? yes : no,
      `${value} ${op} ${other}`,
    );
  }
});

test("RFC 21 rules 1 and 12: empty lists, and whether a field is empty", () => {
  assert.deepEqual(answers({ and: [] }, {}), yes);
  assert.deepEqual(answers({ or: [] }, {}), no);
  assert.deepEqual(answers(is(title, "text", "in", []), { fld_title: "a" }), no);
  assert.deepEqual(answers(is(title, "text", "in", []), { fld_title: null }), unknown);
  assert.deepEqual(answers(is(title, "decimal", "in", ["1", "2.0"]), { fld_title: "2" }), yes);
  assert.deepEqual(answers(is(title, "text", "isEmpty"), { fld_title: null }), yes);
  assert.deepEqual(answers(is(title, "text", "isEmpty"), { fld_title: "" }), no);
});

test("RFC 21 rule 13: an empty text as a param has no value for `contains` and `startsWith`", () => {
  const gap = [false, false];
  for (const op of ["contains", "startsWith"] as const) {
    const given = is(title, "text", op, { param: "mine" });
    const access = (value: string | undefined, own: string | null, condition: CheckedCondition = given) =>
      [condition, { not: condition }].map((one) =>
        fits("access", one, { fld_title: own }, { [checkedParams]: { mine: value } }),
      );
    for (const own of ["", " a", null]) {
      assert.deepEqual(access("", own), gap);
      assert.deepEqual(access(undefined, own), gap);
      assert.deepEqual(
        access("", own, is(title, "text", "eq", { param: "mine" })),
        access("", own, is(title, "text", "eq", "")),
      );
    }
    assert.deepEqual(access(" ", " a"), [true, false], "a space is a text");
    assert.deepEqual(access(" ", ""), [false, true]);
    assert.deepEqual(access("", " a", is(title, "text", op, "")), [true, false], "it stands in the condition itself");
    assert.deepEqual(fits("filter", given, { fld_title: "a" }, { [checkedParams]: { mine: "" } }), true, "a filter");
  }
});

test("RFC 21 rule 13: a param without a value opens nothing, also under `not`", () => {
  const mine = is(team, "id", "eq", { param: "myTeam" });
  const ofMine = is(team, "id", "in", { param: "myTeams" });
  const access = (condition: CheckedCondition, values?: Params[typeof checkedParams]) => {
    const params = values === undefined ? undefined : { [checkedParams]: values };
    return [condition, { not: condition }].map((one) => fits("access", one, { fld_team: blue }, params));
  };
  for (const values of [undefined, {}, { myTeam: undefined, myTeams: undefined }]) {
    assert.deepEqual(access(mine, values), [false, false]);
    assert.deepEqual(access(ofMine, values), [false, false]);
  }
  for (const param of ["toString", "constructor", "__proto__"]) {
    assert.deepEqual(access(is(team, "id", "eq", { param }), {}), [false, false]);
  }
  assert.deepEqual(access(mine, { myTeam: blue }), [true, false]);
  assert.deepEqual(access(mine, { myTeam: red }), [false, true]);
  assert.deepEqual(access(ofMine, { myTeams: [red, blue] }), [true, false]);
  assert.deepEqual(access(ofMine, { myTeams: [] }), [false, true]);
});

test("RFC 21 rule 26: a field that was not loaded throws, also when the answer is certain without it", () => {
  const known = is(title, "text", "eq", "a");
  const other = is(team, "id", "eq", blue);
  const loaded = recordWith({ fld_title: "a" });
  const throwing = {
    ...loaded,
    value: (field: Parameters<typeof loaded.value>[0]) => {
      const value = loaded.value(field);
      if (value === undefined) {
        throw new RangeError("not here");
      }
      return value;
    },
  };
  for (const record of [loaded, throwing]) {
    for (const condition of [other, { or: [known, other] }, { or: [other, known] }, { and: [{ not: known }, other] }]) {
      const plain = plainOf({ kind: "access", condition }, all);
      assert.throws(() => holds(plain, record), {
        name: "TypeError",
        message: "The field app.fld_team was not loaded.",
      });
    }
  }
});

test("a comparison or a form that nobody knows throws, also for an empty field", () => {
  const known = { field: title, op: "eq", form: "text", value: "a" };
  const changes = [
    ...["like", "constructor", "toString", undefined].map((op) => ({ op })),
    ...["varchar", "constructor", "__proto__", undefined].map((form) => ({ form })),
    { op: "isEmpty", form: "varchar" },
    // These are only empty or not.
    ...["json", "localDatetime"].map((form) => ({ form })),
  ];
  for (const change of changes) {
    for (const value of ["a", null]) {
      const plain = { ...known, ...change } as unknown as Plain;
      assert.throws(() => holds(plain, recordWith({ fld_title: value })), TypeError, JSON.stringify([change, value]));
    }
  }
  for (const form of ["json", "localDatetime"] as const) {
    assert.deepEqual(answers(is(title, form, "isEmpty"), { fld_title: null }), yes);
  }
});

test("RFC 21 rule 26: what is no value of a field throws, also when only a gap is asked about", () => {
  for (const wrong of [Promise.resolve(null), Promise.resolve("a"), {}, [], () => "a", 1n, Symbol("a")]) {
    const record = recordWith({ fld_title: wrong as unknown as Item });
    for (const condition of [is(title, "text", "isEmpty"), is(title, "text", "eq", "a")]) {
      for (const one of [condition, { not: condition }]) {
        assert.throws(() => holds(plainOf({ kind: "access", condition: one }, all), record), TypeError);
      }
    }
  }
});

test("a value that does not fit its form throws, and is never compared by a guess", () => {
  const cases: [Form, Item, Operator, Item | readonly Item[] | undefined][] = [
    ["integer", "1", "eq", 1],
    ["bigint", 1, "eq", "1"],
    ["text", "a", "eq", 1],
    ["text", "a", "contains", 1],
    ["boolean", 1, "eq", true],
    ["text", "a", "eq", ["a"]],
    ["text", "a", "in", "a"],
    ["text", "a", "eq", undefined],
  ];
  for (const [form, value, op, other] of cases) {
    assert.throws(() => answers(is(title, form, op, other), { fld_title: value }), TypeError, `${form} ${op} ${other}`);
  }
});
