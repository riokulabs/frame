// What the editor takes as a condition in code: the short form, `{ status: "open" }`, or the long one, which also has "or".
import type { Comparison, FieldValues, RelatedCondition } from "./comparing.ts";
import type { Unavailable } from "./data/data.ts";
import type { EntryOf, LinksOf } from "./listed.ts";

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
/** Takes the place of an option that there is not, so that the error names those there are. */
type CheckedOption<Value, Given> =
  true extends IsWrong<OptionsOf<Value>, InComparison<Given>> ? OptionsOf<Value> : Given;
type RecordIn<E> = E extends { readonly record: infer Fields extends object } ? Fields : unknown;
/** The type of the field at the end of a path, such as `bicycle.customer`. Nothing if a part of it is not there. */
type Behind<E, Path extends string> = {
  [Link in keyof LinksOf<E> & string]: LinksOf<E>[Link] extends readonly [unknown]
    ? never
    : Path extends `${Link}.${infer Rest}`
      ? FieldAt<EntryOf<LinksOf<E>[Link]>, Rest>
      : never;
}[keyof LinksOf<E> & string];
type FieldAt<E, Path extends string> = Path extends keyof RecordIn<E> ? RecordIn<E>[Path] : Behind<E, Path>;
/** In place of a path: what stands there, if it fits the field at its end. */
type CheckedPath<Value, Given> = [Value] extends [never]
  ? never
  : Given extends FieldValues<{ readonly at: Value }>["at"]
    ? CheckedOption<Value, Given>
    : FieldValues<{ readonly at: Value }>["at"];
/** At a relation from the other side: `some` or `none`, with values of the records there. */
type CheckedRelated<Name, Given> =
  Given extends RelatedCondition<infer Values> ? RelatedCondition<ShortWhere<EntryOf<Name>, Values>> : RelatedCondition;
/** At a field with several links: `includes`, whether it is empty, or what `some` and `none` say of the records behind it. */
type CheckedSeveral<Links, Name, Given> =
  Given extends RelatedCondition<object>
    ? Name extends keyof Links
      ? Links[Name] extends readonly [infer Target]
        ? CheckedRelated<Target, Given>
        : Given
      : Given
    : Given;
/** Takes the place of each name that nobody has, so that the error stands there. */
type Checked<E, Given> = {
  readonly [Name in keyof Given]: Name extends keyof RecordIn<E>
    ? RecordIn<E>[Name] extends readonly string[]
      ? CheckedSeveral<LinksOf<E>, Name, Given[Name]>
      : CheckedOption<RecordIn<E>[Name], Given[Name]>
    : unknown extends LinksOf<E>
      ? Name extends `${string}.${string}`
        ? Given[Name]
        : never
      : Name extends keyof LinksOf<E>
        ? LinksOf<E>[Name] extends readonly [infer Target]
          ? CheckedRelated<Target, Given[Name]>
          : never
        : Name extends string
          ? CheckedPath<Behind<E, Name>, Given[Name]>
          : never;
};
/** The short form for the records of this entry. */
export type ShortWhere<E, Given> = Given & (unknown extends E ? unknown : Checked<E, Given>);
/** A value for each field. What a name with a dot leads to is looked up once it is written. */
export type WhereValues<Values extends object> = FieldValues<Values> & {
  readonly [path: `${string}.${string}`]: unknown;
};

/** A time that is worked out when the question is asked. */
type AskedTime =
  { readonly today: number } | { readonly now: true } | { readonly startOf: "day" | "week" | "month" | "year" };
type PlainValue<T> =
  | ([OptionsOf<T>] extends [never] ? Present<T> : OptionsOf<T>)
  | ([Present<T>] extends [string] ? ([OptionsOf<T>] extends [never] ? AskedTime : never) : never);
type OneValue = "eq" | "lt" | "lte" | "gt" | "gte";
type OneText = "contains" | "startsWith" | "ieq" | "icontains" | "istartsWith";
/** `fee.currency`. */
type CurrencyOf<Name extends string, Value> = Value extends { readonly amount: string; readonly currency: string }
  ?
      | { readonly field: `${Name}.currency`; readonly op: "eq"; readonly value: string }
      | { readonly field: `${Name}.currency`; readonly op: "in"; readonly value: readonly string[] }
      | { readonly field: `${Name}.currency`; readonly op: "isEmpty" }
  : never;
interface TimeWithZone {
  readonly local: string;
  readonly zone: string;
}
/** By its moment. Two appointments can have the same one, so there is no "eq" and no "in". */
type OfTimeWithZone<Name extends string> =
  | {
      readonly field: Name;
      readonly op: Exclude<OneValue, "eq">;
      readonly value: string | TimeWithZone | AskedTime;
    }
  | { readonly field: Name; readonly op: "isEmpty" };
type OfOther<Name extends string, Value> =
  | { readonly field: Name; readonly op: OneValue; readonly value: PlainValue<Value> }
  | { readonly field: Name; readonly op: "in"; readonly value: readonly PlainValue<Value>[] }
  | { readonly field: Name; readonly op: OneText; readonly value: string }
  | { readonly field: Name; readonly op: "isEmpty" }
  | CurrencyOf<Name, Present<Value>>;
type IsAny<T> = 0 extends 1 & T ? true : false;
type OfField<Values extends object> = {
  readonly [Name in keyof Values & string]: true extends IsAny<Values[Name]>
    ? OfOther<Name, Values[Name]>
    : [Present<Values[Name]>] extends [TimeWithZone]
      ? OfTimeWithZone<Name>
      : OfOther<Name, Values[Name]>;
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
