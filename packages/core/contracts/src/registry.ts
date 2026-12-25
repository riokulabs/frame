// What code brings to an app, in one form for every kind of thing: a route today, and later actions, hooks and services.
// Whoever loads files works with entries alone. What is special about a kind stands in one module of that kind.

export interface RegistryEntry<Definition = unknown> {
  /** Such as "route". */
  readonly kind: string;
  /** What tells it from others of its kind. Empty if its definition has none that is a text. */
  readonly name: string;
  /** `app`, or the key of a plugin. */
  readonly owner: string;
  readonly file: string;
  /** What the `define` function of the kind gave. Nobody has checked it before `check`. */
  readonly definition: Definition;
  /** What the code of a plugin holds itself, where `definition` is a copy of it. */
  readonly original?: unknown;
}

export interface EntryProblem {
  readonly code: string;
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}

/** `App` is what the kind has to know of the app to check its entries. */
export interface EntryKind<Definition, Prepared, App> {
  readonly kind: string;
  /** The property of its definition that tells it from others of its kind: `name`, if nothing stands here. */
  readonly namedBy?: "id";
  /** Whether a plugin may bring it. */
  readonly fromPlugins: boolean;
  /** More entries that follow from this one, also of another kind. */
  derive(entry: RegistryEntry<Definition>): readonly RegistryEntry[];
  /** What the manifest of a plugin has to state beside the name, so that a review sees it. */
  manifest(entry: RegistryEntry<Definition>): Readonly<Record<string, unknown>>;
  /** Every problem at once. */
  check(entries: readonly RegistryEntry<Definition>[], app: App): readonly EntryProblem[];
  /** What somebody should know and that keeps no app from running. Called only if `check` finds nothing. */
  notes(entries: readonly RegistryEntry<Definition>[], app: App): readonly EntryProblem[];
  /** What the running app uses. Called only if no kind has a problem. */
  prepare(entries: readonly RegistryEntry<Definition>[], app: App): Prepared;
}

export const defineKind = <Definition, Prepared, App>(
  kind: EntryKind<Definition, Prepared, App>,
): EntryKind<Definition, Prepared, App> => Object.freeze({ ...kind });
