// What code reads and changes through `ctx.data` (RFC 24), and what it knows of the fields there (RFC 46).

import type { Kinds } from "./action.ts";
import type { Everything } from "./comparing.ts";
import type { Each, FoundRecord, HistoryOptions, HistoryPage, ListQuestion, Page, PageQuestion } from "./data/data.ts";
import type { Exactly, InCode, Including, ListedField, Marks, None, With } from "./include.ts";
import type { CollectionName, Entry, EntryOf, Registry } from "./listed.ts";
import type { Changes } from "./live/live.ts";
import type { LongWhere, ShortWhere, WhereValues } from "./where.ts";

export type { CollectionName, Entry, Registry };

export type RecordValues = Readonly<Record<string, unknown>>;

/** What the caller had seen of the record. */
export interface Seen {
  readonly version?: number;
  readonly expectedEditVersion?: number;
}

export type Got = RecordValues & { readonly id: string; readonly version: number };

/** With `certain`, whoever may not read everything that the question is about gets `access.denied`, and never "none". */
export interface FindOptions {
  readonly certain?: boolean;
}
/**
 * An answer can lack what somebody else saved in the last 5 seconds. With `strong: true`, it has everything that was saved
 * before this request began, or in a job, before this try. For `find`, `page` and `each`, it stands in the question. An action
 * never reads anything old, so it changes nothing there.
 *
 * It keeps nobody else out: what was read can change a moment later. Code that reads a value and then saves something by it belongs into an
 * action, or changes the record with its version.
 */
export interface StrongOption {
  readonly strong?: boolean;
}

/** What the relations bring along: `{ customer: true }`, or a question for each, as in `find`. */
export interface IncludeOptions {
  readonly include?: InCode;
}

/** What code asks without the ID of a record (RFC 27 rules 46 to 50). A record that is hidden is as good as none. */
interface Finding {
  /**
   * Every record that fits, as a list: `const invoices = await data.invoice.find({ where: { status: "open" } })`. If these are
   * too many for one answer, it fails with `data.query_too_large`, and never gives a part of them. For a part there is
   * `page`, and for very many there is `each`.
   *
   * What whoever asks has saved before is there at once, and what others saved after 5 seconds at the latest. With
   * `strong: true` in the question, that is there at once too.
   *
   * As from outside, but without `from`. `where` can also say for each field a value or a comparison, as in `findOne`. A key that is there with `undefined` throws a `TypeError`. What it found is not
   * locked. A field in `restricted` throws `access.field_denied` when the code reads it.
   *
   * A field with several links is there only if `include` names it. Otherwise it throws a `TypeError` when the code reads it.
   */
  find(question: ListQuestion, options?: FindOptions): Promise<readonly FoundRecord[]>;
  /**
   * As `find`, but only `limit` records: `const { records, more, next } = await data.invoice.page({ limit: 25 })`. While there
   * is `more`, the same question with `next` as its `after` gives the page behind this one. Such a mark is good only for
   * whoever asked, and for code with the same `runsAs`, so a route can hand it on.
   */
  page(question: PageQuestion, options?: FindOptions): Promise<Page>;
  /**
   * Every record that fits, one after another, however many there are:
   * `for await (const invoice of data.invoice.each({ sort: ["due"] }))`. It asks for 200 at a time. What others change
   * meanwhile counts as it is when its turn comes. A loop that adds records which fit its own question does not end.
   */
  readonly each: Each;
  /**
   * The first record by its ID that fits: for each field a value, or a comparison such as `lt(5)`. Without any, or with
   * `undefined` or `null`, it throws a `TypeError`. So does an object or a list that no function for comparing made.
   * With `include`, what its relations lead to comes along, as in `get`.
   */
  findOne(
    values: RecordValues,
    options?: FindOptions & StrongOption & IncludeOptions,
  ): Promise<FoundRecord | undefined>;
  /** Whether a record fits, said as in `findOne`. It is always `certain` and `strong`. Only a `unique` field stops two at the same moment. */
  exists(values: RecordValues): Promise<boolean>;
  /**
   * How many records fit, said as in `findOne`: the exact number of those that whoever asks may see. `count()` and
   * `count(all())` count every one. It locks nothing.
   */
  count(...which: [] | [values: RecordValues | Everything, options?: FindOptions & StrongOption]): Promise<number>;
  /**
   * Who changed this record, when, and what: the newest entries first, 100 at most. A field that somebody for whom the code
   * runs may not read is missing, with its name. Fails with `data.not_found` if the record is not there for them, and with
   * `access.denied` if they may read it only as it is now: a grant with a condition opens its past only with
   * `history: true`. What this action has changed itself is not there yet. `core.keepValues` says how long values are kept, 90 days without it, and `core.keepHistory` the same for entries, 400 days.
   * A deleted record has its history too. For 30 days its last values decide who may read it, and then only who may read
   * every record of the collection.
   */
  history(id: string, options?: HistoryOptions): Promise<HistoryPage>;
}

/** With `currency`, only amounts in this one are added up, and there is one sum. */
type OneCurrency = FindOptions & StrongOption & { readonly currency: string };

export interface ReadCollection extends Finding {
  /**
   * Adds up a field over the records that fit, said as in `count`: an `integer`, a `bigint`, a `decimal` or a `money`.
   * It is exact, and a text with as many digits after the point as the field has. A `money` gives one amount for each
   * currency. Empty values do not count, and over nothing it is 0. Fails with `access.field_not_readable` if the field, or
   * one that is compared, is hidden on any record that whoever asks may see, also on one that does not fit.
   */
  sum(
    ...which: [field: string] | [field: string, values: RecordValues | Everything, options?: Partial<OneCurrency>]
  ): Promise<string | Kinds["money"] | readonly Kinds["money"][]>;
  /**
   * Gives the fields that everybody may read for whom the code runs, or those of `select`. Fails with `data.not_found` if
   * the record is not there for them. A field that they may not read throws `access.field_denied`, in `select` and when
   * the code reads it.
   *
   * With `include`, a relation has the record that it leads to in place of its ID: `{ include: { project: true } }`. One
   * that is hidden or gone is `{ unavailable: true }`, as in a list. That is one more statement for each relation.
   *
   * A field with several links has the IDs of all records behind it that whoever asks may read. If there are others, its
   * name stands in `moreHidden`. With `include`, it has the records in place of the IDs, as in `find`.
   */
  get(id: string, options?: { readonly select?: readonly string[] } & StrongOption & IncludeOptions): Promise<Got>;
}

/** What `data` has besides, in the code of a GET route for members. */
export interface ListenCollection extends ReadCollection {
  /**
   * Lets a page hear when records change, as the whole answer of the route: `return data.invoice.changes({ where: { project } })`.
   * `where` is said as in `find`. The page listens with `EventSource`. It gets the ID and the version of each record that has
   * changed and that it may read, and never a value. Whoever loses the right, or signs out, hears nothing more.
   */
  changes(question?: { readonly where?: object }): Changes;
}

export interface Collection extends ReadCollection {
  /** `lock` is for the record itself, and not for what `include` brings along. */
  get(
    id: string,
    options?: { readonly select?: readonly string[]; readonly lock?: boolean } & StrongOption & IncludeOptions,
  ): Promise<Got>;
  create(values: RecordValues & { readonly id?: string }): Promise<{ readonly id: string; readonly version: number }>;
  update(id: string, values: RecordValues, seen?: Seen): Promise<{ readonly version: number }>;
  /**
   * Moves a record into the trash, with what belongs to it. Fails with `data.version_conflict` if this action read the
   * record and somebody else changed it since, and with `data.in_use` if a record that has to stay points to it.
   */
  delete(id: string, seen?: Seen): Promise<void>;
  /** Adds to numbers, without a word about what was there. */
  add(
    id: string,
    amounts: Readonly<Record<string, number | string>>,
    seen?: Seen,
  ): Promise<{ readonly version: number }>;
}

type NamesOf<Values, Type> = {
  [Name in keyof Values]-?: Exclude<Values[Name], null | undefined> extends Type ? Name : never;
}[keyof Values] &
  string;
/** An entry names no numbers if its records never change. Then each field is one that could be a number, or a text for one. */
type Numbers<E extends Entry> = [E["numbers"]] extends [never] ? NamesOf<E["record"], number | string> : E["numbers"];

/** A question whose condition is said in the short form or in the long one. */
type Asked<Of, E extends Entry, Where, Name, Include> = Omit<Of, "where" | "select" | "include"> & {
  readonly where?: ShortWhere<E, Where> | LongWhere<E["record"]>;
  readonly select?: readonly Name[];
  readonly include?: Exactly<E, Include>;
};
/** What a question finds: the fields that were selected, and what the relations bring along. */
type Found<E extends Entry, Name extends FieldOf<E>, Include> = With<E, Name, Include> & Marks;

interface ReadFields<E extends Entry> extends Pick<Finding, "history"> {
  /** As in `ReadCollection`. `where` says for each field a value, or a comparison such as `lt(5)`. The long form has "or" too. */
  find<
    const Where extends WhereValues<E["record"]>,
    Name extends ListedField<E> = ListedField<E>,
    const Include extends Including<E> = None,
  >(
    question: Asked<ListQuestion, E, Where, Name, Include>,
    options?: FindOptions,
  ): Promise<readonly Found<E, Name, Include>[]>;
  /** As in `ReadCollection`: `limit` records, and whether there are more. */
  page<
    const Where extends WhereValues<E["record"]>,
    Name extends ListedField<E> = ListedField<E>,
    const Include extends Including<E> = None,
  >(
    question: Asked<PageQuestion, E, Where, Name, Include>,
    options?: FindOptions,
  ): Promise<Omit<Page, "records"> & { readonly records: readonly Found<E, Name, Include>[] }>;
  /** As in `ReadCollection`: every record that fits, one after another. `where` is said as in `find`. */
  each<
    const Where extends WhereValues<E["record"]>,
    Name extends ListedField<E> = ListedField<E>,
    const Include extends Including<E> = None,
  >(
    question: Asked<ListQuestion, E, Where, Name, Include>,
    options?: FindOptions,
  ): AsyncIterable<Found<E, Name, Include>>;
  /** As in `ReadCollection`: the first record by its ID that fits. */
  findOne<const Where extends WhereValues<E["record"]>, const Include extends Including<E> = None>(
    values: ShortWhere<E, Where>,
    options?: FindOptions & StrongOption & { readonly include?: Exactly<E, Include> },
  ): Promise<Found<E, FieldOf<E>, Include> | undefined>;
  /** As in `ReadCollection`. It is always `certain` and `strong`. */
  exists<const Where extends WhereValues<E["record"]>>(values: ShortWhere<E, Where>): Promise<boolean>;
  /** As in `ReadCollection`: how many records fit. */
  count<const Where extends WhereValues<E["record"]>>(
    ...which: [] | [values: ShortWhere<E, Where> | Everything, options?: FindOptions & StrongOption]
  ): Promise<number>;
  /** As in `ReadCollection`. */
  sum<const Where extends WhereValues<E["record"]>>(
    field: NamesOf<E["record"], Kinds["money"]>,
    values: ShortWhere<E, Where> | Everything,
    options: OneCurrency,
  ): Promise<Kinds["money"]>;
  sum<const Where extends WhereValues<E["record"]>>(
    field: NamesOf<E["record"], Kinds["money"]>,
    ...which: [] | [values: ShortWhere<E, Where> | Everything, options?: FindOptions & StrongOption]
  ): Promise<readonly Kinds["money"][]>;
  sum<const Where extends WhereValues<E["record"]>>(
    field: Numbers<E>,
    ...which: [] | [values: ShortWhere<E, Where> | Everything, options?: FindOptions & StrongOption]
  ): Promise<string>;
  /** As in `ReadCollection`. With `select`, the type has the fields that were named, `id` and `version`. */
  get<Name extends FieldOf<E> = FieldOf<E>, const Include extends Including<E> = None>(
    id: string,
    options?: { readonly select?: readonly Name[]; readonly include?: Exactly<E, Include> } & StrongOption,
  ): Promise<With<E, Name, Include> & Pick<Marks, "moreHidden">>;
}
interface Fields<E extends Entry> extends ReadFields<E> {
  get<Name extends FieldOf<E> = FieldOf<E>, const Include extends Including<E> = None>(
    id: string,
    options?: {
      readonly select?: readonly Name[];
      readonly lock?: boolean;
      readonly include?: Exactly<E, Include>;
    } & StrongOption,
  ): Promise<With<E, Name, Include> & Pick<Marks, "moreHidden">>;
  create(values: E["create"] & { readonly id?: string }): Promise<{ readonly id: string; readonly version: number }>;
  update(id: string, values: E["update"], seen?: Seen): Promise<{ readonly version: number }>;
  /** As in `Collection`. */
  delete(id: string, seen?: Seen): Promise<void>;
  /** Adds to numbers, without a word about what was there. */
  add(id: string, amounts: Amounts<E["numbers"]>, seen?: Seen): Promise<{ readonly version: number }>;
}
/** `data.invoice.issue(id)` runs the action "invoice.issue", so whoever takes this step needs the right to it. */
type Steps<Of> = {
  readonly [Name in keyof Of]: (id: string, values?: Of[Name], seen?: Seen) => Promise<{ readonly version: number }>;
};
type FieldOf<E extends Entry> = keyof E["record"] & string;
/** Without a name it is `never`, because an object without names would take every name. */
type Amounts<Name extends string> = [Name] extends [never] ? never : { readonly [N in Name]?: number | string };

/** Asks first whether anything is listed, because the framework itself is compiled without a list. */
type Known<Name, Typed, Other> = keyof Registry extends never ? Other : [EntryOf<Name>] extends [Entry] ? Typed : Other;
/** What code reads of the collection with this name. */
type ReadOf<Name> = Known<Name, ReadFields<EntryOf<Name> & Entry>, ReadCollection>;
type CollectionOf<Name> = Name extends "core.member"
  ? ReadOf<Name> // Only the actions of the core change a member.
  : Known<Name, Fields<EntryOf<Name> & Entry> & Steps<(EntryOf<Name> & Entry)["steps"]>, Collection>;

/** The collections of an app as their code writes them, such as `data.invoice`. Until they are listed, any name is one. */
type ByName<Listed, Any> = keyof Registry extends never ? { readonly [name: string]: Any } : Listed;
/**
 * All that code can do with records. One of a plugin has two parts: `data["csat.survey"]`. For a name that can be one of
 * several, say that any fields will do: `(data[name] as Collection).get(id)`.
 */
export interface Data extends ByName<{ readonly [Name in CollectionName]: CollectionOf<Name> }, Collection> {}
/** What only reads. */
export interface ReadData extends ByName<{ readonly [Name in CollectionName]: ReadOf<Name> }, ReadCollection> {}

interface ListenFields<E extends Entry> extends ReadFields<E> {
  /** As in `ListenCollection`. */
  changes<const Where extends WhereValues<E["record"]>>(question?: {
    readonly where?: ShortWhere<E, Where> | LongWhere<E["record"]>;
  }): Changes;
}
/** Nobody hears of a member who changed. */
type ListenOf<Name> = Name extends "core.member"
  ? ReadOf<Name>
  : Known<Name, ListenFields<EntryOf<Name> & Entry>, ListenCollection>;
/** What only reads, in a route that can answer with a stream. */
export interface ListenData extends ByName<{ readonly [Name in CollectionName]: ListenOf<Name> }, ListenCollection> {}

/**
 * Inside the framework, where a name is only known when the app runs: takes the whole name of a collection. Throws for one
 * that none has, and names those there are.
 */
export type ReadAccess = (collection: string) => ReadCollection;
export type DataAccess = (collection: string) => Collection;
