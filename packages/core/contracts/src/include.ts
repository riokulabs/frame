// What code names in `include`, and the type of the record that comes back with it.
import type { FieldValues } from "./comparing.ts";
import type { FoundRecord, Question, Unavailable } from "./data/data.ts";
import type { Entry, EntryOf } from "./listed.ts";
import type { LongWhere, ShortWhere } from "./where.ts";

/** Where nothing is known of the fields. `true` brings all fields of what is there. */
export type InCode = Readonly<Record<string, true | InQuestion>>;
/** Without `limit`, a list has every record. */
interface InQuestion extends Pick<Question, "where" | "select" | "sort" | "limit"> {
  readonly include?: InCode;
}
/** Nothing is included. */
export type None = Readonly<Record<never, never>>;

/** An app whose file was written before it had this says nothing of its relations. Then each name is taken. */
type LinksOf<E> = E extends { readonly links: infer Links extends object } ? Links : unknown;
type RecordOf<Name> = EntryOf<Name> extends { readonly record: infer Fields extends object } ? Fields : FoundRecord;
type NameOf<Name> = keyof RecordOf<Name> & string;

/** At most one record. */
interface OfOne<Name> {
  readonly select?: readonly ListedIn<Name>[];
  readonly include?: Including<EntryOf<Name>>;
}
interface OfSeveral<Name> extends OfOne<Name> {
  readonly where?: FieldValues<RecordOf<Name>> | LongWhere<RecordOf<Name>>;
  readonly sort?: readonly string[];
  readonly limit?: number;
}
type AskedOf<Link> = Link extends readonly [infer Name] ? OfSeveral<Name> : OfOne<Link>;
/** For each relation of these records, `true` or what is wanted of the records behind it. */
export type Including<E> =
  unknown extends LinksOf<E>
    ? InCode
    : [keyof LinksOf<E>] extends [never]
      ? Readonly<Record<string, never>>
      : { readonly [Name in keyof LinksOf<E>]?: true | AskedOf<LinksOf<E>[Name]> };

type TargetOf<Link> = Link extends readonly [infer Name] ? Name : Link;
type ExactlyIn<Link, Given> = Given extends true
  ? true
  : {
      readonly [Key in keyof Given]: Key extends keyof AskedOf<Link>
        ? Key extends "include"
          ? Exactly<EntryOf<TargetOf<Link>>, Given[Key]>
          : Key extends "where"
            ? WhereIn<RecordOf<TargetOf<Link>>, Given[Key]>
            : Given[Key]
        : never;
    };
type WhereIn<Values extends object, Given> = Given extends LongWhere<Values> ? Given : ShortWhere<Values, Given>;
/** Takes the place of each name that nobody has, on each level, so that the error stands there. */
export type Exactly<E, Given> =
  unknown extends LinksOf<E>
    ? Given
    : Given & {
        readonly [Name in keyof Given]: Name extends keyof LinksOf<E>
          ? ExactlyIn<LinksOf<E>[Name], Given[Name]>
          : never;
      };

/** The fields with several links. Only the one record that code asked for by itself has their IDs. */
type SeveralIn<E> =
  unknown extends LinksOf<E>
    ? never
    : {
        [Name in keyof LinksOf<E>]: LinksOf<E>[Name] extends readonly [unknown] ? Name : never;
      }[keyof LinksOf<E>];
/** What each of several records has by itself. The other fields come with `include`. */
export type ListedField<E extends Entry> = Exclude<keyof E["record"] & string, SeveralIn<E>>;
/** What an answer says of the fields of a record that are not all there. */
export type Marks = Pick<FoundRecord, "restricted" | "moreHidden">;

type ListedIn<Name> = EntryOf<Name> extends infer E extends Entry ? ListedField<E> : NameOf<Name>;
type SelectIn<Name, Given> = Given extends { readonly select: readonly (infer Field)[] }
  ? Field & ListedIn<Name>
  : ListedIn<Name>;
type IncludeIn<Given> = Given extends { readonly include: infer Inside } ? Inside : None;
type Shown<Name, Given> =
  EntryOf<Name> extends infer E extends Entry
    ? With<E, SelectIn<Name, Given> & keyof E["record"], IncludeIn<Given>> & Marks
    : FoundRecord;
type Brought<Link, Given, Value> = Link extends readonly [infer Name]
  ? { readonly records: readonly Shown<Name, Given>[]; readonly more: boolean }
  : Shown<Link, Given> | Unavailable | Extract<Value, null>;
type ValueIn<Values, Name> = Name extends keyof Values ? Values[Name] : never;

/** The fields with these names, `id` and `version`, and in place of each relation in `Include` what it leads to. */
export type With<E extends Entry, Name extends keyof E["record"], Include> = [keyof Include] extends [never]
  ? Pick<E["record"], Name> & { readonly id: string; readonly version: number }
  : Omit<Pick<E["record"], Name>, keyof Include> & {
      readonly id: string;
      readonly version: number;
    } & (unknown extends LinksOf<E>
        ? { readonly [Link in keyof Include]: unknown }
        : {
            readonly [Link in keyof Include & keyof LinksOf<E>]: Brought<
              LinksOf<E>[Link],
              Include[Link],
              ValueIn<E["record"], Link>
            >;
          });
