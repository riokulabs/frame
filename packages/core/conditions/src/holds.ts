// Answers a condition for one record in memory (RFC 21 rules 12, 16, 18, 19, 21, 26, 34 and 38).
import { checkForm, compare, compareAmounts, find, isAmount } from "./compare.ts";
import { checkedParams, type Item, type Params, type Part, type Way } from "./condition.ts";
import { fold } from "./fold/fold.ts";
import { keyOf, needsOf, type Plain, wayKeyOf } from "./plain.ts";

/** A record, or what was loaded of it. */
export interface Loaded {
  /** Null for an empty field. It throws when the field was not loaded. */
  value(field: Part): Item | null;
  /**
   * Whether the condition fits one of all related records, hidden and deleted ones included: which of them count stands
   * in the condition. It throws when the relation was not loaded. `isNone`: the answer "no" opens something, so it is only for
   * whoever knows every one of them.
   */
  has(relation: Way, condition: Plain, isNone: boolean): boolean;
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
      const isNone = !("some" in part);
      return hasRelated(record, part.relation, isNone ? part.none : part.some, isNone) !== isNone;
    }
    const value = values.get(keyOf(part.field)) ?? null;
    return passes(part, "currencyOf" in part.field ? currencyIn(value) : value, params);
  };
  return fits(plain);
}

/** A promise would count as true everywhere, so a forgotten `await` would open every record. */
function hasRelated(record: Loaded, relation: Way, condition: Plain | undefined, isNone: boolean): boolean {
  if (condition === undefined) {
    throw new TypeError("The plain form asks about related records only with `some` and `none`.");
  }
  const has: unknown = given(`relation ${wayKeyOf(relation)}`, () => record.has(relation, condition, isNone));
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
  if (isAmount(value)) {
    // Read once, so that a value that changes is the same in each comparison.
    const { amount, currency } = value;
    if (typeof amount === "string" && typeof currency === "string") {
      return { amount, currency };
    }
  }
  throw new TypeError(`The field ${keyOf(field)} has something that is no value.`);
}

function currencyIn(value: Item | null): string | null {
  if (value !== null && !isAmount(value)) {
    throw new TypeError("Only an amount has a currency.");
  }
  return value === null ? null : value.currency;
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
function passes(
  { op, form, value: wanted, whenEmpty, folded }: Comparison,
  loaded: Item | null,
  params: Params | undefined,
): boolean {
  const value = folded && typeof loaded === "string" ? fold(loaded) : loaded;
  const isAboutGap = op === "isEmpty" || op === "isPresent";
  checkForm(form, !isAboutGap);
  if (isAboutGap) {
    return (value === null) === (op === "isEmpty");
  }
  if (op !== "in" && op !== "notIn" && op !== "isOther" && !Object.hasOwn(comparisons, op)) {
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
  if (isParam && other === "" && whenEmpty !== undefined) {
    return whenEmpty;
  }
  if (op === "in" || op === "notIn") {
    return listOf(op, other).some((item) => compare(form, value, item) === 0) === (op === "in");
  }
  if (isList(other)) {
    throw new TypeError(`The comparison ${op} takes no list.`);
  }
  if (op === "isOther" || isAmount(value)) {
    return amountPasses(op, compareAmounts(form, value, other));
  }
  return comparisons[op](value, other, form);
}

/** An amount in another currency passes nothing but `isOther`, also none of the opposites (rule 34). */
function amountPasses(op: Comparison["op"], order: ReturnType<typeof compareAmounts>): boolean {
  if (op !== "isOther" && !Object.hasOwn(orders, op)) {
    throw new TypeError(`The comparison ${op} does not exist for an amount.`);
  }
  if (order === "another currency" || op === "isOther") {
    return order === "another currency" && op === "isOther";
  }
  return orders[op as keyof typeof orders](order);
}

/** `Array.isArray` alone does not know a list that cannot be changed. */
const isList = (value: Item | readonly Item[]): value is readonly Item[] => Array.isArray(value);

const paramIn = (params: Params | undefined, name: string) =>
  params !== undefined && Object.hasOwn(params[checkedParams], name) ? params[checkedParams][name] : undefined;

function listOf(op: string, value: Item | readonly Item[]): readonly Item[] {
  if (!isList(value)) {
    throw new TypeError(`The comparison ${op} needs a list.`);
  }
  return value;
}

type Compare = (value: Item, other: Item, form: Comparison["form"]) => boolean;

const orders = {
  lt: (order: number) => order < 0,
  lte: (order: number) => order <= 0,
  gt: (order: number) => order > 0,
  gte: (order: number) => order >= 0,
};
type Compared = Exclude<Comparison["op"], "isEmpty" | "isPresent" | "isOther" | "in" | "notIn">;
const comparisons: Readonly<Record<Compared, Compare>> = {
  eq: (value, other, form) => compare(form, value, other) === 0,
  ne: (value, other, form) => compare(form, value, other) !== 0,
  lt: (value, other, form) => orders.lt(compare(form, value, other)),
  lte: (value, other, form) => orders.lte(compare(form, value, other)),
  gt: (value, other, form) => orders.gt(compare(form, value, other)),
  gte: (value, other, form) => orders.gte(compare(form, value, other)),
  contains: (value, other) => find(value, other) !== -1,
  notContains: (value, other) => find(value, other) === -1,
  startsWith: (value, other) => find(value, other) === 0,
  notStartsWith: (value, other) => find(value, other) !== 0,
};
