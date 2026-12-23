// Answers a condition for one record in memory (RFC 21 rules 12, 18, 19, 21 and 26).
import { checkForm, compare, find } from "./compare.ts";
import { checkedParams, type Item, type Params, type Part } from "./condition.ts";
import { keyOf, needsOf, type Plain } from "./plain.ts";

/** A record, or what was loaded of it. */
export interface Loaded {
  /** Null for an empty field. It throws when the field was not loaded. */
  value(field: Part): Item | null;
}

type Comparison = Extract<Plain, { field: Part }>;
type Values = ReadonlyMap<string, Item | null>;

/** Whether the record fits. It throws when a field was not loaded, also when the others are enough: a guess could open something. */
export function holds(plain: Plain, record: Loaded, params?: Params): boolean {
  const values: Values = new Map(needsOf(plain).fields.map((field) => [keyOf(field), loadedValue(record, field)]));
  const fits = (part: Plain): boolean => {
    if ("and" in part) {
      return part.and.every(fits);
    }
    return "or" in part ? part.or.some(fits) : passes(part, values.get(keyOf(part.field)) ?? null, params);
  };
  return fits(plain);
}

function loadedValue(record: Loaded, field: Part): Item | null {
  let value: Item | null | undefined;
  let cause: unknown;
  try {
    value = record.value(field);
  } catch (error) {
    cause = error;
  }
  if (value === undefined) {
    throw new TypeError(`The field ${keyOf(field)} was not loaded.`, { cause });
  }
  return value;
}

/** An empty field and a param without a value pass nothing else (rule 21). */
function passes({ op, form, value: given }: Comparison, value: Item | null, params: Params | undefined): boolean {
  const isAboutGap = op === "isEmpty" || op === "isPresent";
  checkForm(form, !isAboutGap);
  if (isAboutGap) {
    return (value === null) === (op === "isEmpty");
  }
  if (op !== "in" && op !== "notIn" && !Object.hasOwn(comparisons, op)) {
    throw new TypeError("Nobody knows this comparison.");
  }
  const isParam = typeof given === "object" && "param" in given;
  const other = isParam ? paramIn(params, given.param) : given;
  if (other === undefined && !isParam) {
    throw new TypeError(`The comparison ${op} needs a value.`);
  }
  if (value === null || other === undefined) {
    return false;
  }
  if (op === "in" || op === "notIn") {
    return listOf(op, other).some((item) => compare(form, value, item) === 0) === (op === "in");
  }
  if (typeof other === "object") {
    throw new TypeError(`The comparison ${op} takes no list.`);
  }
  return comparisons[op](value, other, form);
}

const paramIn = (params: Params | undefined, name: string) =>
  params !== undefined && Object.hasOwn(params[checkedParams], name) ? params[checkedParams][name] : undefined;

function listOf(op: string, value: Item | readonly Item[]): readonly Item[] {
  if (typeof value !== "object") {
    throw new TypeError(`The comparison ${op} needs a list.`);
  }
  return value;
}

type Compare = (value: Item, other: Item, form: Comparison["form"]) => boolean;

const comparisons: Readonly<Record<Exclude<Comparison["op"], "isEmpty" | "isPresent" | "in" | "notIn">, Compare>> = {
  eq: (value, other, form) => compare(form, value, other) === 0,
  ne: (value, other, form) => compare(form, value, other) !== 0,
  lt: (value, other, form) => compare(form, value, other) < 0,
  lte: (value, other, form) => compare(form, value, other) <= 0,
  gt: (value, other, form) => compare(form, value, other) > 0,
  gte: (value, other, form) => compare(form, value, other) >= 0,
  contains: (value, other) => find(value, other) !== -1,
  notContains: (value, other) => find(value, other) === -1,
  startsWith: (value, other) => find(value, other) === 0,
  notStartsWith: (value, other) => find(value, other) !== 0,
};
