// Answers a condition for one record in memory (RFC 21 rules 12, 16, 18, 19, 21 and 26).
import { checkForm, compare, find } from "./compare.ts";
import { checkedParams, type Item, type Params, type Part, type Way } from "./condition.ts";
import { keyOf, needsOf, type Plain, wayKeyOf } from "./plain.ts";

/** A record, or what was loaded of it. */
export interface Loaded {
  /** Null for an empty field. It throws when the field was not loaded. */
  value(field: Part): Item | null;
  /**
   * Whether the condition fits one of all related records, hidden and deleted ones included: which of them count stands
   * in the condition. It throws when the relation was not loaded.
   */
  has(relation: Way, condition: Plain): boolean;
}

type Comparison = Extract<Plain, { field: Part }>;
type Values = ReadonlyMap<string, Item | null>;

/** Whether the record fits. It throws when something was not loaded, also when the rest is enough: a guess could open something. */
export function holds(plain: Plain, record: Loaded, params?: Params): boolean {
  const values: Values = new Map(needsOf(plain).fields.map((field) => [keyOf(field), loadedValue(record, field)]));
  // Without `some` and `every` of JavaScript, which would stop before a relation that was not loaded.
  const fits = (part: Plain): boolean => {
    if ("and" in part) {
      return !part.and.map(fits).includes(false);
    }
    if ("or" in part) {
      return part.or.map(fits).includes(true);
    }
    if ("isMissing" in part) {
      return paramIn(params, part.isMissing) === undefined;
    }
    if ("relation" in part) {
      return hasRelated(record, part.relation, "some" in part ? part.some : part.none) === "some" in part;
    }
    return passes(part, values.get(keyOf(part.field)) ?? null, params);
  };
  return fits(plain);
}

/** A promise would count as true everywhere, so a forgotten `await` would open every record. */
function hasRelated(record: Loaded, relation: Way, condition: Plain | undefined): boolean {
  if (condition === undefined) {
    throw new TypeError("The plain form asks about related records only with `some` and `none`.");
  }
  const has: unknown = given(`relation ${wayKeyOf(relation)}`, () => record.has(relation, condition));
  if (typeof has !== "boolean") {
    throw new TypeError("Whether there is such a related record has to be true or false.");
  }
  return has;
}

/** A promise would count as "not empty", so a forgotten `await` would open records here too. */
function loadedValue(record: Loaded, field: Part): Item | null {
  const value: unknown = given(`field ${keyOf(field)}`, () => record.value(field));
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  throw new TypeError(`The field ${keyOf(field)} has something that is no value.`);
}

/** What the record says. `undefined` or an error means that this was not loaded. */
function given<T>(what: string, ask: () => T): Exclude<T, undefined> {
  let answer: T | undefined;
  let cause: unknown;
  try {
    answer = ask();
  } catch (error) {
    cause = error;
  }
  if (answer === undefined) {
    throw new TypeError(`The ${what} was not loaded.`, { cause });
  }
  return answer as Exclude<T, undefined>;
}

/** An empty field and a param without a value pass nothing else (rule 21). */
function passes({ op, form, value: wanted }: Comparison, value: Item | null, params: Params | undefined): boolean {
  const isAboutGap = op === "isEmpty" || op === "isPresent";
  checkForm(form, !isAboutGap);
  if (isAboutGap) {
    return (value === null) === (op === "isEmpty");
  }
  if (op !== "in" && op !== "notIn" && !Object.hasOwn(comparisons, op)) {
    throw new TypeError("Nobody knows this comparison.");
  }
  const isParam = typeof wanted === "object" && "param" in wanted;
  const other = isParam ? paramIn(params, wanted.param) : wanted;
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
