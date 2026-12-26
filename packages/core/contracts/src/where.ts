// What the editor takes as a condition in code: the short form, `{ status: "open" }`, or the long one, which also has "or".
import type { Comparison } from "./comparing.ts";
import type { Unavailable } from "./data/data.ts";

type Present<T> = Exclude<T, Unavailable | null | undefined>;
/** The options of an `enum` and the states. Nothing for a field that takes any text, and for one that is no text. */
type OptionsOf<T> = [Present<T>] extends [string] ? (string extends Present<T> ? never : Present<T>) : never;
/** Whether a text that is written out is none of the options. A variable that can be any text is taken. */
type IsWrong<Options, Given> = [Options] extends [never]
  ? false
  : string extends Given
    ? false
    : Given extends string
      ? Given extends Options
        ? false
        : true
      : false;
type InComparison<Given> = Given extends Comparison<infer Compared> ? Compared : Given;
/** Takes the place of each field that nobody has, and of each option that there is not, so that the error names it. */
type Checked<Values, Given> = {
  readonly [Name in keyof Given]: Name extends keyof Values
    ? true extends IsWrong<OptionsOf<Values[Name]>, InComparison<Given[Name]>>
      ? OptionsOf<Values[Name]>
      : Given[Name]
    : never;
};
/** The short form for these fields. */
export type ShortWhere<Values extends object, Given> = Given & Checked<Values, Given>;

/** A time that is worked out when the question is asked. */
type AskedTime =
  { readonly today: number } | { readonly now: true } | { readonly startOf: "day" | "week" | "month" | "year" };
type PlainValue<T> =
  | ([OptionsOf<T>] extends [never] ? Present<T> : OptionsOf<T>)
  | ([Present<T>] extends [string] ? ([OptionsOf<T>] extends [never] ? AskedTime : never) : never);
type OneValue = "eq" | "lt" | "lte" | "gt" | "gte";
type OneText = "contains" | "startsWith" | "ieq" | "icontains" | "istartsWith";
type OfField<Values extends object> = {
  readonly [Name in keyof Values & string]:
    | { readonly field: Name; readonly op: OneValue; readonly value: PlainValue<Values[Name]> }
    | { readonly field: Name; readonly op: "in"; readonly value: readonly PlainValue<Values[Name]>[] }
    | { readonly field: Name; readonly op: OneText; readonly value: string }
    | { readonly field: Name; readonly op: "isEmpty" }
    /** Behind a relation, or the currency of an amount: `customer.name`, `fee.currency`. */
    | { readonly field: `${Name}.${string}`; readonly op: OneValue | OneText | "in"; readonly value: unknown }
    | { readonly field: `${Name}.${string}`; readonly op: "isEmpty" };
}[keyof Values & string];
/** Related records are of another collection, whose fields nothing here knows. */
type OfRelated =
  | { readonly relation: string; readonly some: object }
  | { readonly relation: string; readonly every: object }
  | { readonly relation: string; readonly none: object };
export type LongWhere<Values extends object> =
  | { readonly and: readonly LongWhere<Values>[] }
  | { readonly or: readonly LongWhere<Values>[] }
  | { readonly not: LongWhere<Values> }
  | OfField<Values>
  | OfRelated;
