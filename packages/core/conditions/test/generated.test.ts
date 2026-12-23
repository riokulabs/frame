// Random conditions about random records, answered by `holds` and by the rules read directly (RFC 21 rules 12 to 15).
// Nothing here uses the code under test to work out an answer: otherwise both would have the same mistake.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CheckedCondition,
  checkedParams,
  holds,
  type Item,
  type Kind,
  type Operator,
  type Plain,
  plainOf,
} from "@unpublished/conditions";
import type { Form } from "@unpublished/contracts";
import { all, app, type Random, randomFrom, recordWith } from "./support/helpdesk.ts";

type Truth = boolean | "unknown";
type Comparison = Extract<CheckedCondition, { form: Form }>;
type ParamValues = Record<string, Item | readonly Item[] | undefined>;
interface Case {
  readonly kind: Kind;
  readonly condition: CheckedCondition;
  readonly record: Record<string, Item | null>;
  readonly params: ParamValues;
}

/** The values of each form in their order, written by hand. Those in one list are the same value. */
const orders: Partial<Record<Form, readonly (readonly Item[])[]>> = {
  text: [
    [""],
    ["%"],
    ["100%"],
    ["B"],
    ["\\"],
    ["a"],
    ["a "],
    ["a_b"],
    ["ab"],
    ["\uff5e"],
    ["\u{1f600}"],
    ["\u{1f600}a"],
  ],
  integer: [[-10], [-9], [0, -0], [9], [10]],
  float: [[-1.5], [0, -0], [1e-7], [2.5]],
  bigint: [["-10"], ["-9"], ["0"], ["9"], ["10"], ["9007199254740992"], ["9007199254740993"]],
  decimal: [["-10"], ["-9.5", "-9.50"], ["0", "0.00"], ["9"], ["10", "10.0"], ["12.05"], ["12.5", "12.50"]],
  boolean: [[false], [true]],
  date: [["1999-12-31"], ["2026-01-02"], ["2026-12-22"]],
  time: [["09:59:59"], ["10:00:00"]],
  datetime: [
    ["2026-12-22T09:00:00.999Z"],
    ["2026-12-22T10:00:00Z", "2026-12-22T10:00:00.000Z"],
    ["2026-12-22T10:00:00.05Z", "2026-12-22T10:00:00.050Z"],
    ["2026-12-22T10:00:00.5Z", "2026-12-22T10:00:00.500Z"],
  ],
  id: [["0197f0c2-0000-7000-8000-00000000000a"], ["0197f0c2-0000-7000-8000-00000000000b"]],
};
const forms = Object.keys(orders) as Form[];
/** Texts and decimals have the most ways to go wrong, so they come up more often. */
const drawn: readonly Form[] = [...forms, ...Array<Form>(8).fill("text"), ...Array<Form>(4).fill("decimal")];
const placeOf = (form: Form, value: unknown) =>
  (orders[form] ?? []).findIndex((same) => same.some((one) => Object.is(one, value)));

function operatorsFor(form: Form): Operator[] {
  const order: Operator[] = ["lt", "lte", "gt", "gte"];
  return [
    ...(["isEmpty", "eq"] as const),
    ...(form === "boolean" ? [] : (["in"] as const)),
    ...(form === "boolean" || form === "id" ? [] : order),
    ...(form === "text" ? (["contains", "startsWith"] as const) : []),
  ];
}

function comparisonFrom(random: Random, kind: Kind, params: ParamValues): Comparison {
  const form = random(drawn);
  const op = random(operatorsFor(form));
  const field = app(`fld_${form}`);
  if (op === "isEmpty") {
    return { field, op, form };
  }
  const item = () => random(random(orders[form] ?? []));
  const value = op === "in" ? random([[], [item()], [item(), item()]]) : item();
  if (kind === "filter" || random([true, false])) {
    return { field, op, form, value };
  }
  const param = `param${Object.keys(params).length}`;
  params[param] = random([value, value, undefined]);
  return { field, op, form, value: { param } };
}

function conditionFrom(random: Random, kind: Kind, params: ParamValues, levels: number): CheckedCondition {
  const what = levels === 0 ? "comparison" : random(["and", "or", "not", "not", "comparison"]);
  if (what === "comparison") {
    return comparisonFrom(random, kind, params);
  }
  const part = () => conditionFrom(random, kind, params, levels - 1);
  if (what === "not") {
    return { not: part() };
  }
  const parts = random([0, 1, 2, 2, 3, 3]);
  return { [what]: Array.from({ length: parts }, part) } as unknown as CheckedCondition;
}

function caseFrom(random: Random): Case {
  const kind = random(["filter", "access"] as const);
  const params: ParamValues = {};
  const condition = conditionFrom(random, kind, params, 3);
  const values = forms.map((form) => [`fld_${form}`, random([null, random(random(orders[form] ?? []))])]);
  return { kind, condition, record: Object.fromEntries(values), params };
}

/** Rule 14, and for a filter its two values. */
const opposite = (truth: Truth): Truth => (truth === "unknown" ? truth : !truth);

/** Rules 12 to 14. `seen` gets what happened on the way. */
function truthOf(one: Case, condition: CheckedCondition, seen: Set<string>): Truth {
  if ("not" in condition) {
    const inner = truthOf(one, condition.not, seen);
    seen.add(`not ${inner}`);
    return opposite(inner);
  }
  if ("and" in condition || "or" in condition) {
    const isAnd = "and" in condition;
    const parts = (isAnd ? condition.and : condition.or).map((part) => truthOf(one, part, seen));
    // One part that is false decides `and`, and one that is true decides `or`.
    return parts.includes(!isAnd) ? !isAnd : parts.includes("unknown") ? "unknown" : isAnd;
  }
  assert.ok("form" in condition); // No relations here.
  seen.add(condition.op);
  return compared(one, condition, seen);
}

function compared({ kind, record, params }: Case, { form, op, value }: Comparison, seen: Set<string>): Truth {
  const own = record[`fld_${form}`] ?? null;
  if (op === "isEmpty") {
    return own === null;
  }
  const other = typeof value === "object" && "param" in value ? params[value.param] : value;
  if (other === undefined) {
    seen.add("a param without a value");
  }
  if (own === null || other === undefined) {
    return kind === "filter" ? false : "unknown";
  }
  const [a, b] = [placeOf(form, own), placeOf(form, other)];
  const characters = [...`${own}`];
  const wanted = [...`${other}`];
  const standsAt = (at: number) => wanted.every((character, index) => characters[at + index] === character);
  const all: Record<Exclude<Operator, "isEmpty">, () => boolean> = {
    eq: () => a === b,
    in: () => (other as readonly Item[]).some((item) => placeOf(form, item) === a),
    lt: () => a < b,
    lte: () => a <= b,
    gt: () => a > b,
    gte: () => a >= b,
    contains: () => [...characters, ""].some((_, at) => standsAt(at)),
    startsWith: () => standsAt(0),
  };
  return all[op]();
}

function operatorsIn(plain: Plain): string[] {
  if ("and" in plain || "or" in plain) {
    return ("and" in plain ? plain.and : plain.or).flatMap(operatorsIn);
  }
  return "op" in plain ? [plain.op] : [];
}

test("RFC 21 rules 12 to 15: 3,000 random conditions give the answer of the rules read directly", () => {
  const random = randomFrom(20261223);
  const seen = new Set<string>();
  for (let count = 0; count < 3000; count += 1) {
    const one = caseFrom(random);
    const expected = truthOf(one, one.condition, seen) === true;
    const plain = plainOf(one, all);
    const actual = holds(plain, recordWith(one.record), { [checkedParams]: one.params });
    assert.equal(
      actual,
      expected,
      JSON.stringify(one, (_, value) => (value === undefined ? "no value" : value), 1),
    );
    seen.add(`${one.kind} ${actual}`);
    for (const op of operatorsIn(plain)) {
      seen.add(`plain ${op}`);
    }
  }
  const comparisons = ["isEmpty", "eq", "in", "lt", "lte", "gt", "gte", "contains", "startsWith"];
  const opposites = ["isPresent", "ne", "notIn", "notContains", "notStartsWith"];
  const needed = [
    ...comparisons,
    ...[...comparisons, ...opposites].map((op) => `plain ${op}`),
    ...["not unknown", "not true", "not false", "a param without a value"],
    ...["filter true", "filter false", "access true", "access false"],
  ];
  assert.deepEqual(
    needed.filter((what) => !seen.has(what)),
    [],
  );
});
