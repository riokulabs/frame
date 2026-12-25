// The one place through which all goes that code brings to an app. It knows no kind by name: whoever prepares the app
// gives it the kinds, and each of them checks and prepares its own entries.
import {
  type EntryKind,
  type EntryProblem,
  type RegistryEntry,
  safeText,
  safeValue,
  someText,
} from "@unpublished/contracts";

type Kinds<App> = readonly EntryKind<unknown, unknown, App>[];

export interface ExportedValue {
  readonly file: string;
  readonly value: unknown;
  /** If `value` is a copy. */
  readonly original?: unknown;
}

export interface RegistryOptions<App> {
  readonly kinds: Kinds<App>;
  readonly entries: readonly RegistryEntry[];
  readonly app: App;
  /** A text with a secret in it is not shown. */
  readonly holdsSecret?: (text: string) => boolean;
}

export interface PreparedEntries {
  readonly entries: readonly RegistryEntry[];
  /** What this kind made of its entries for the running app. */
  of<Prepared>(kind: Pick<EntryKind<unknown, Prepared, never>, "kind" | "prepare">): Prepared;
}

export type RegistryResult =
  | { readonly ok: true; readonly prepared: PreparedEntries; readonly notes: readonly EntryProblem[] }
  | { readonly ok: false; readonly problems: readonly EntryProblem[] };

/** Reads a property without running code of the app. Nothing for a getter, and for a proxy that throws. */
function storedText(holder: unknown, name: string): string | undefined {
  if (typeof holder !== "object" || holder === null) {
    return undefined;
  }
  try {
    const value: unknown = Object.getOwnPropertyDescriptor(holder, name)?.value;
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Finds the entries among what files export. `others` are the exports that belong to none of these kinds. */
export function entriesIn<Exported extends ExportedValue>(
  kinds: readonly Pick<EntryKind<unknown, unknown, never>, "kind" | "namedBy">[],
  owner: string,
  exports: readonly Exported[],
): { readonly entries: readonly RegistryEntry[]; readonly others: readonly Exported[] } {
  const namedBy = new Map(kinds.map((kind) => [kind.kind, kind.namedBy ?? "name"]));
  const entries = new Map<unknown, RegistryEntry>();
  const others: Exported[] = [];
  for (const exported of exports) {
    const { file, value } = exported;
    const kind = storedText(value, "kind");
    const property = kind && namedBy.get(kind);
    if (!kind || !property) {
      others.push(exported);
    } else if (!entries.has(value)) {
      // One that two files export is still one.
      const name = storedText(value, property) ?? "";
      const { original } = exported;
      entries.set(value, { kind, name, owner, file, definition: value, ...(original !== undefined && { original }) });
    }
  }
  return { entries: [...entries.values()], others };
}

/** Checks all entries and prepares them for running, or gives every problem of every kind. */
export function prepareEntries<App>(options: RegistryOptions<App>): RegistryResult {
  const { kinds, app, holdsSecret = () => false } = options;
  const entries = withDerived(kinds, options.entries);
  const ofKind = ({ kind }: { readonly kind: string }) => entries.filter((entry) => entry.kind === kind);
  const problems = kinds.flatMap((kind) => kind.check(ofKind(kind), app));
  const withoutSecrets = secretRemover(entries, holdsSecret);
  if (problems.length > 0) {
    return { ok: false, problems: problems.map(withoutSecrets) };
  }
  const prepared = new Map(kinds.map((kind) => [kind.kind, kind.prepare(ofKind(kind), app)]));
  return {
    ok: true,
    notes: kinds.flatMap((kind) => kind.notes(ofKind(kind), app)).map(withoutSecrets),
    prepared: {
      entries,
      of<Prepared>({ kind }: { readonly kind: string }): Prepared {
        if (!prepared.has(kind)) {
          throw new TypeError(`This app was prepared without the kind ${safeValue(kind)}.`);
        }
        return prepared.get(kind) as Prepared;
      },
    },
  };
}

/** What follows from an entry can have entries that follow from it in turn. */
function withDerived<App>(kinds: Kinds<App>, given: readonly RegistryEntry[]): readonly RegistryEntry[] {
  const kindOf = new Map(kinds.map((kind) => [kind.kind, kind]));
  const all = [...given];
  for (const entry of all) {
    all.push(...(kindOf.get(entry.kind)?.derive(entry) ?? []));
  }
  return all;
}

/**
 * Leaves out the text of a problem or a note that has a secret in it. A long name is cut when it is shown, and half a
 * secret is not found any more. So the text is left out too if there is a secret in an entry of the same file.
 */
function secretRemover(entries: readonly RegistryEntry[], holdsSecret: (text: string) => boolean) {
  const files = new Set(
    entries
      .filter(({ name, definition }) => someText([name, definition], holdsSecret, { runs: false }))
      .map(({ file }) => safeText(file)),
  );
  return (problem: EntryProblem): EntryProblem =>
    holdsSecret(problem.message) || holdsSecret(problem.fix) || problem.where.some((file) => files.has(file))
      ? {
          ...problem,
          message: "The text of the problem is left out, because it contains a secret.",
          fix: "take the secret out of this file. Then the problem is shown.",
        }
      : problem;
}
