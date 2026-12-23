// What code reads and changes through `ctx.data` (RFC 24).

/** The framework lists the collections of an app here, in a file that it writes (RFC 46). No plugin does. */
// biome-ignore lint/suspicious/noEmptyInterface: only an interface can be added to from another package.
export interface Registry {}
/** The name of a collection. Any text, as long as the app has listed none. */
export type CollectionName = keyof Registry extends never ? string : keyof Registry & string;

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

/** Takes the whole name of a collection. Throws for a name that none has, and names those there are. */
export type ReadAccess = <Name extends CollectionName>(collection: Name) => ReadCollection;
export type DataAccess = <Name extends CollectionName>(collection: Name) => Collection;
