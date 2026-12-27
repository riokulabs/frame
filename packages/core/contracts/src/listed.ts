// The collections of an app and their fields, as the types of its code know them (RFC 46).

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
  /** What each step of a state takes, by its name. */
  readonly steps?: object;
  /** Where its relations lead: the name of a collection, or a list with this name if there can be several records. */
  readonly links?: object;
}

/** One whose entry is `unknown` takes and gives every field. So does a name that can be one of those. */
export type EntryOf<Name> = Name extends keyof Registry ? Registry[Name] : unknown;
/** Where its relations lead. An app whose file was written before it had this says nothing of them: then each name is taken. */
export type LinksOf<E> = E extends { readonly links: infer Links extends object } ? Links : unknown;
