// How code says which records it means, beside "is equal": `count({ dueOn: lt(today()) })`. Only these functions make a
// comparison. An object that came in as JSON never is one, so nobody can send a comparison where the code expects a value.

import type { Money } from "./amounts/amounts.ts";
import type { Unavailable } from "./data/data.ts";

type Operator = "lt" | "lte" | "gt" | "gte" | "in" | "contains" | "startsWith" | "ieq" | "icontains" | "istartsWith";
type Span = "day" | "week" | "month" | "year";
export type ComparisonPart<T = unknown> =
  | { readonly op: Operator; readonly value: T | Moment | readonly (T | Moment)[] }
  | { readonly op: "isEmpty" }
  | { readonly op: "isNotEmpty" };

/** What a field has to fulfil. */
export class Comparison<T> {
  /** Never there. Without it, a comparison of texts would fit a number, because the types do not show what is private. */
  declare readonly compares?: T;
  readonly #parts: readonly ComparisonPart<T>[];

  constructor(parts: readonly ComparisonPart<T>[]) {
    this.#parts = parts;
  }

  /** Nothing if this is no comparison. */
  static partsOf(value: unknown): readonly ComparisonPart[] | undefined {
    return typeof value === "object" && value !== null && #parts in value ? value.#parts : undefined;
  }
}

/** A time that is worked out when the question is asked. It stands where a value stands. */
export class Moment {
  readonly #asked: object;

  constructor(asked: object) {
    this.#asked = asked;
  }

  /** As a question from outside says it. Nothing if this is no such time. */
  static askedBy(value: unknown): object | undefined {
    return typeof value === "object" && value !== null && #asked in value ? value.#asked : undefined;
  }
}

/** Every record, said in so many words. */
export class Everything {
  readonly #isEverything = true;

  static is(value: unknown): value is Everything {
    return typeof value === "object" && value !== null && #isEverything in value;
  }
}

interface Compare {
  (value: Moment): Comparison<string>;
  <T>(value: T): Comparison<T>;
}
const comparing = (op: Operator) => (value: unknown) => new Comparison<never>([{ op, value: value as never }]);

export const lt: Compare = comparing("lt");
export const lte: Compare = comparing("lte");
export const gt: Compare = comparing("gt");
export const gte: Compare = comparing("gte");
/** One of these values. An empty list fits nothing. */
export const oneOf: <const T>(values: readonly T[]) => Comparison<T> = comparing("in");
export const contains: (text: string) => Comparison<string> = comparing("contains");
export const startsWith: (text: string) => Comparison<string> = comparing("startsWith");
/** The same text, without regard to case and accents. So are the next two. */
export const ieq: (text: string) => Comparison<string> = comparing("ieq");
export const icontains: (text: string) => Comparison<string> = comparing("icontains");
export const istartsWith: (text: string) => Comparison<string> = comparing("istartsWith");
/** The field has no value. */
export const empty = (): Comparison<never> => new Comparison([{ op: "isEmpty" }]);
export const notEmpty = (): Comparison<never> => new Comparison([{ op: "isNotEmpty" }]);

/** Two at once: `both(gte(from), lt(to))`. */
export function both<T>(one: Comparison<T>, other: Comparison<T>): Comparison<T> {
  const parts = [one, other].map((each) => Comparison.partsOf(each));
  if (parts.includes(undefined)) {
    throw new TypeError("both: expected two comparisons, such as gte(from) and lt(to).");
  }
  return new Comparison(parts.flatMap((each) => (each ?? []) as readonly ComparisonPart<T>[]));
}

/** For a field with a day: today, or so many days later. */
export const today = (days = 0): Moment => new Moment({ today: days });
/** For a field with a time. */
export const now = (): Moment => new Moment({ now: true });
/** For a field with a time: when this day, week, month or year began. */
export const startOf = (span: Span): Moment => new Moment({ startOf: span });
/** Every record: for `count` and `sum`, if they have options too. */
export const all = (): Everything => new Everything();

/** The options of a field are suggested, and any other text is taken. */
type Loose<T> = T extends string ? T | (string & {}) : T;
type ValueOf<T> = [T] extends [string]
  ? Loose<T> | Moment | Comparison<string>
  : [T] extends [object]
    ? Comparison<T> | (T extends { readonly amount: string } ? Money | Comparison<Money> : never)
    : T | Comparison<T>;
/** Which records: for each field that is named, a value or a comparison. */
export type FieldValues<Values extends object> = {
  readonly [Name in keyof Values]?: ValueOf<Exclude<Values[Name], Unavailable | null | undefined>>;
};
