// Random conditions about random records, answered by `holds` and by the rules read directly (RFC 21 rules 12 to 15,
// 34 and 35).
// Nothing here uses the code under test to work out an answer: otherwise both would have the same mistake.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Amount,
  type CheckedCondition,
  checkedParams,
  type ExactOperator,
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

const currencies = ["EUR", "USD", "KWD"];
const fee = app("fld_fee");
const amountFrom = (random: Random): Amount => ({
  amount: `${random(random(orders.decimal ?? []))}`,
  currency: random(currencies),
});

/** About an amount, or only about its currency. */
function amountComparisonFrom(random: Random, kind: Kind, params: ParamValues): Comparison {
  if (random([true, false, false])) {
    const field = { currencyOf: fee };
    return random([
      { field, op: "eq", form: "text", value: random(currencies) },
      { field, op: "in", form: "text", value: random([[], [random(currencies)], [random(currencies), "EUR"]]) },
    ] as const);
  }
  const about = { field: fee, form: "decimal", isAmount: true } as const;
  const op = random(["isEmpty", "lt", "lte", "gt", "gte"] as const);
  return op === "isEmpty"
    ? { ...about, op }
    : { ...about, op, value: valueFrom(random, kind, params, amountFrom(random)) };
}

/** The value itself, or for access perhaps a param that stands for it or has none. */
function valueFrom(
  random: Random,
  kind: Kind,
  params: ParamValues,
  value: Item | readonly Item[],
  others: readonly Item[] = [],
) {
  if (kind === "filter" || random([true, false])) {
    return value;
  }
  const param = `param${Object.keys(params).length}`;
  params[param] = random([value, value, undefined, ...others]);
  return { param };
}

function comparisonFrom(random: Random, kind: Kind, params: ParamValues): Comparison {
  if (random([true, false, false, false])) {
    return amountComparisonFrom(random, kind, params);
  }
  const form = random(drawn);
  const op = random(operatorsFor(form));
  const field = app(`fld_${form}`);
  if (op === "isEmpty") {
    return { field, op, form };
  }
  const item = () => random(random(orders[form] ?? []));
  const value = op === "in" ? random([[], [item()], [item(), item()]]) : item();
  return {
    field,
    op,
    form,
    value: valueFrom(random, kind, params, value, form === "text" && op !== "in" ? [""] : []),
  };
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
  const record = { ...Object.fromEntries(values), fld_fee: random([null, amountFrom(random), amountFrom(random)]) };
  return { kind, condition, record, params };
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

function compared(one: Case, { field, form, op, value, isAmount }: Comparison, seen: Set<string>): Truth {
  const { kind, record, params } = one;
  const amount = record.fld_fee as Amount | null;
  const isAboutCurrency = "currencyOf" in field;
  const own = isAboutCurrency ? (amount?.currency ?? null) : isAmount ? amount : (record[`fld_${form}`] ?? null);
  if (op === "isEmpty") {
    return own === null;
  }
  const isParam = typeof value === "object" && "param" in value;
  const given = isParam ? params[value.param] : value;
  const isEmptyParam = isParam && given === "" && (op === "contains" || op === "startsWith");
  if (isEmptyParam) {
    seen.add(`an empty param for ${op}`);
  }
  const other = isEmptyParam ? undefined : given;
  if (other === undefined) {
    seen.add("a param without a value");
  }
  if (own === null || other === undefined) {
    return kind === "filter" ? false : "unknown";
  }
  if (isAboutCurrency) {
    seen.add(`the currency ${op}`);
    return op === "eq" ? own === other : (other as readonly Item[]).includes(own);
  }
  if (isAmount && (own as Amount).currency !== (other as Amount).currency) {
    seen.add(`another currency for ${kind}`);
    return "unknown"; // Rule 34, for both kinds.
  }
  const [a, b] = isAmount
    ? [placeOf(form, (own as Amount).amount), placeOf(form, (other as Amount).amount)]
    : [placeOf(form, own), placeOf(form, other)];
  const characters = [...`${own}`];
  const wanted = [...`${other}`];
  const standsAt = (at: number) => wanted.every((character, index) => characters[at + index] === character);
  const all: Record<Exclude<ExactOperator, "isEmpty">, () => boolean> = {
    eq: () => a === b,
    in: () => (other as readonly Item[]).some((item) => placeOf(form, item) === a),
    lt: () => a < b,
    lte: () => a <= b,
    gt: () => a > b,
    gte: () => a >= b,
    contains: () => [...characters, ""].some((_, at) => standsAt(at)),
    startsWith: () => standsAt(0),
  };
  // Those without capital letters and accents have a test of their own.
  return all[op as keyof typeof all]();
}

function operatorsIn(plain: Plain): string[] {
  if ("and" in plain || "or" in plain) {
    return ("and" in plain ? plain.and : plain.or).flatMap(operatorsIn);
  }
  return "op" in plain ? [plain.op] : [];
}

test("RFC 21 rules 12 to 15, 34 and 35: 3,000 random conditions give the answer of the rules read directly", () => {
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
    ...["an empty param for contains", "an empty param for startsWith"],
    ...["the currency eq", "the currency in", "another currency for filter", "another currency for access"],
    ...["filter true", "filter false", "access true", "access false"],
  ];
  assert.deepEqual(
    needed.filter((what) => !seen.has(what)),
    [],
  );
});
