// What code reads and changes through `ctx.data` (RFC 24), and what it knows of the fields there (RFC 46).

/** The framework lists the collections of an app here, in a file that it writes (RFC 46). No plugin does. */
// biome-ignore lint/suspicious/noEmptyInterface: only an interface can be added to from another package.
export interface Registry {}
/** The name of a collection. Any text, as long as the app has listed none. */
export type CollectionName = keyof Registry extends never ? string : keyof Registry & string;

/** What `Registry` says about a collection whose fields are known. */
export interface Entry {
  /** What `get` gives. */
  readonly record: object;
  readonly create: object;
  readonly update: object;
  /** The names that `add` takes. */
  readonly numbers: string;
}

export type RecordValues = Readonly<Record<string, unknown>>;

/** What the caller had seen of the record. */
export interface Seen {
  readonly version?: number;
  readonly expectedEditVersion?: number;
}

export type Got = RecordValues & { readonly id: string; readonly version: number };

export interface ReadCollection {
  /**
   * Gives the fields that everybody may read for whom the code runs, or those of `select`. Fails with `data.not_found` if
   * the record is not there for them. A field that they may not read throws `access.field_denied`, in `select` and when
   * the code reads it.
   */
  get(id: string, options?: { readonly select?: readonly string[] }): Promise<Got>;
}

export interface Collection extends ReadCollection {
  get(id: string, options?: { readonly select?: readonly string[]; readonly lock?: boolean }): Promise<Got>;
  create(values: RecordValues & { readonly id?: string }): Promise<{ readonly id: string; readonly version: number }>;
  update(id: string, values: RecordValues, seen?: Seen): Promise<{ readonly version: number }>;
  /** Adds to numbers, without a word about what was there. */
  add(
    id: string,
    amounts: Readonly<Record<string, number | string>>,
    seen?: Seen,
  ): Promise<{ readonly version: number }>;
}

interface ReadFields<E extends Entry> {
  /** As in `ReadCollection`. With `select`, the type has the fields that were named, `id` and `version`. */
  get<Name extends keyof E["record"] & string = keyof E["record"] & string>(
    id: string,
    options?: { readonly select?: readonly Name[] },
  ): Promise<Selected<E, Name>>;
}
interface Fields<E extends Entry> extends ReadFields<E> {
  get<Name extends keyof E["record"] & string = keyof E["record"] & string>(
    id: string,
    options?: { readonly select?: readonly Name[]; readonly lock?: boolean },
  ): Promise<Selected<E, Name>>;
  create(values: E["create"] & { readonly id?: string }): Promise<{ readonly id: string; readonly version: number }>;
  update(id: string, values: E["update"], seen?: Seen): Promise<{ readonly version: number }>;
  /** Adds to numbers, without a word about what was there. */
  add(id: string, amounts: Amounts<E["numbers"]>, seen?: Seen): Promise<{ readonly version: number }>;
}
type Selected<E extends Entry, Name extends keyof E["record"]> = Pick<E["record"], Name> & Pick<Got, "id" | "version">;
/** Without a name it is `never`, because an object without names would take every name. */
type Amounts<Name extends string> = [Name] extends [never] ? never : { readonly [N in Name]?: number | string };

/** One whose entry is `unknown` takes and gives every field. So does a name that can be one of those. */
type EntryOf<Name> = Name extends keyof Registry ? Registry[Name] : unknown;
/** Asks first whether anything is listed, because the framework itself is compiled without a list. */
type Known<Name, Typed, Other> = keyof Registry extends never ? Other : [EntryOf<Name>] extends [Entry] ? Typed : Other;
type ReadOf<Name> = Known<Name, ReadFields<EntryOf<Name> & Entry>, ReadCollection>;
type CollectionOf<Name> = Known<Name, Fields<EntryOf<Name> & Entry>, Collection>;

/** Takes the whole name of a collection. Throws for a name that none has, and names those there are. */
export type ReadAccess = <Name extends CollectionName>(collection: Name) => ReadOf<Name>;
export type DataAccess = <Name extends CollectionName>(collection: Name) => CollectionOf<Name>;
