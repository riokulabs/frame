// How code says which records it means, beside "is equal": `count({ dueOn: lt(today()) })`. Only these functions make a
// comparison. An object that came in as JSON never is one, so nobody can send a comparison where the code expects a value.

import type { Money } from "./amounts/amounts.ts";
import type { Unavailable } from "./data/data.ts";
import { type SignedDuration, signedSecondsOf } from "./duration.ts";

type Operator = "lt" | "lte" | "gt" | "gte" | "in" | "contains" | "startsWith" | "ieq" | "icontains" | "istartsWith";
type Span = "day" | "week" | "month" | "year";
export type ComparisonPart<T = unknown> =
  | { readonly op: Operator; readonly value: T | Moment | readonly (T | Moment)[] }
  | { readonly op: "isEmpty" }
  | { readonly op: "isNotEmpty" }
  /** The ID of one of the records to which a field with several links points. */
  | { readonly op: "includes"; readonly value: unknown }
  /** What does not fit: a value, or a comparison. */
  | { readonly op: "not"; readonly value: unknown };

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

/** What a `Moment` asks for. */
export type AskedMoment =
  | { readonly kind: "now"; readonly seconds: number }
  | { readonly kind: "today"; readonly days: number }
  | { readonly kind: "startOf"; readonly span: Span };

/** A time that is worked out when the question is asked. It stands where a value stands. */
export class Moment {
  readonly #asked: AskedMoment;

  constructor(asked: AskedMoment) {
    this.#asked = asked;
  }

  /** Nothing if this is no such time. */
  static askedBy(value: unknown): AskedMoment | undefined {
    return typeof value === "object" && value !== null && #asked in value ? value.#asked : undefined;
  }
}

const secondsOfDay = 86_400;
const mostDays = 10_000;

/** In seconds, below zero for the past. Throws for whatever is no such length, or goes further than a question may. */
function lengthOf(name: "now" | "today", add: unknown): number {
  const seconds = signedSecondsOf(
    add,
    name === "today" ? ["day", "week"] : ["second", "minute", "hour", "day", "week"],
  );
  if (seconds === undefined || Math.abs(seconds) > mostDays * secondsOfDay) {
    const example = typeof add === "number" && Number.isInteger(add) && Math.abs(add) > 1 ? `${add} days` : "-7 days";
    const units = name === "today" ? "days or weeks" : "seconds, minutes, hours, days or weeks";
    throw new TypeError(
      `${name}: expected a length of time in words, such as ${name}("${example}"), in ${units} and at most ${mostDays} days.`,
    );
  }
  return seconds;
}

/**
 * What one of the related records has, or none of them. It stands at a field with several links, or at the name of a relation
 * from the other side.
 */
export class RelatedCondition<Values = object> {
  /** Never there. It shows the types what was asked. */
  declare readonly asks?: Values;
  readonly #asked: { readonly quantifier: "some" | "none"; readonly given: readonly unknown[] };

  constructor(quantifier: "some" | "none", given: readonly unknown[]) {
    this.#asked = { quantifier, given };
  }

  /** `given` is empty if any record will do. Nothing if this is no such condition. */
  static askedBy(
    value: unknown,
  ): { readonly quantifier: "some" | "none"; readonly given: readonly unknown[] } | undefined {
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
/** A field with several links points to this record: `{ devices: includes(id) }`. */
export const includes = (id: string): Comparison<readonly string[]> =>
  new Comparison<readonly string[]>([{ op: "includes", value: id }]);
/** The field has no value. */
export const empty = (): Comparison<never> => new Comparison([{ op: "isEmpty" }]);
export const notEmpty = (): Comparison<never> => new Comparison([{ op: "isNotEmpty" }]);

/**
 * Whatever does not have this value, or does not fit this comparison: `not("open")`, `not(oneOf(["open", "late"]))`. An empty
 * field fits, and an amount in another currency does not. Behind a relation, no record on the way fits, and a hidden one does not.
 */
export const not: {
  (value: Moment): Comparison<string>;
  <const T>(value: T | Comparison<T>): Comparison<T>;
} = (value: unknown) => {
  if (value === undefined || value === null) {
    throw new TypeError(`not: ${value} is no value. For a field with any value, use notEmpty().`);
  }
  return new Comparison<never>([{ op: "not", value }]);
};

const related =
  (quantifier: "some" | "none") =>
  <const Values extends object = object>(...given: [] | [values: Values]): RelatedCondition<Values> => {
    if (given.length > 0 && (given[0] === undefined || given[0] === null)) {
      const any = quantifier === "some" ? "that there is one" : "that there is none";
      throw new TypeError(`${quantifier}: expected an object with values. To ask only ${any}, leave it out.`);
    }
    return new RelatedCondition<Values>(quantifier, given);
  };
/** One of the related records has these values: `{ "line.repair": some({ price: gt(5) }) }`. Without any: there is one. */
export const some = related("some");
/** None of the related records has these values. Without any: there is none. */
export const none = related("none");

/** Two at once: `both(gte(from), lt(to))`. */
export function both<T>(one: Comparison<T>, other: Comparison<T>): Comparison<T> {
  const parts = [one, other].map((each) => Comparison.partsOf(each));
  if (parts.includes(undefined)) {
    throw new TypeError("both: expected two comparisons, such as gte(from) and lt(to).");
  }
  return new Comparison(parts.flatMap((each) => (each ?? []) as readonly ComparisonPart<T>[]));
}

/** Today, or a day before or after it: `today("-7 days")`, `today("1 week")`. Beside a field with a time, the beginning of that day. */
export const today = (add?: `${number} ${"day" | "week"}${"" | "s"}`): Moment =>
  new Moment({ kind: "today", days: add === undefined ? 0 : lengthOf("today", add) / secondsOfDay });
/** This moment, or one before or after it: `now("-2 hours")`. Beside a field with a day, the day of that moment. */
export const now = (add?: SignedDuration): Moment =>
  new Moment({ kind: "now", seconds: add === undefined ? 0 : lengthOf("now", add) });
/** For a field with a time: when this day, week, month or year began. */
export const startOf = (span: Span): Moment => new Moment({ kind: "startOf", span });
/** Every record: for `count` and `sum`, if they have options too. */
export const all = (): Everything => new Everything();

/** The options of a field are suggested, and any other text is taken. */
type Loose<T> = T extends string ? T | (string & {}) : T;
type ValueOf<T> = [T] extends [readonly string[]]
  ? Comparison<readonly string[]> | RelatedCondition<object>
  : [T] extends [string]
    ? Loose<T> | Moment | Comparison<string>
    : [T] extends [object]
      ?
          | Comparison<T>
          | (T extends { readonly amount: string } ? Money | Comparison<Money> : never)
          // By its moment, with a moment too: `gte(now())`.
          | (T extends { readonly local: string; readonly zone: string } ? Comparison<string> : never)
      : T | Comparison<T>;
/** Which records: for each field that is named, a value or a comparison. */
export type FieldValues<Values extends object> = {
  readonly [Name in keyof Values]?: ValueOf<Exclude<Values[Name], Unavailable | null | undefined>>;
};
