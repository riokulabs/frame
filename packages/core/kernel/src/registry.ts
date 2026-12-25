// The one place through which all goes that code brings to an app. It knows no kind by name: whoever prepares the app
// gives it the kinds, and each of them checks and prepares its own entries.
import { isDeepStrictEqual } from "node:util";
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
}

/** What the manifest of a plugin states of each entry, by the name of the kind and of the entry. */
export type StatedEntries = ReadonlyMap<string, ReadonlyMap<string, Readonly<Record<string, unknown>>>>;

export interface RegistryOptions<App> {
  readonly kinds: Kinds<App>;
  readonly entries: readonly RegistryEntry[];
  readonly app: App;
  /** By the key of the plugin. Without plugins that bring entries, it is not needed. */
  readonly manifests?: ReadonlyMap<string, StatedEntries>;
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
  kinds: readonly { readonly kind: string }[],
  owner: string,
  exports: readonly Exported[],
): { readonly entries: readonly RegistryEntry[]; readonly others: readonly Exported[] } {
  const known = new Set(kinds.map(({ kind }) => kind));
  const entries = new Map<unknown, RegistryEntry>();
  const others: Exported[] = [];
  for (const exported of exports) {
    const { file, value } = exported;
    const kind = storedText(value, "kind");
    if (kind === undefined || !known.has(kind)) {
      others.push(exported);
    } else if (!entries.has(value)) {
      // One that two files export is still one.
      entries.set(value, { kind, name: storedText(value, "name") ?? "", owner, file, definition: value });
    }
  }
  return { entries: [...entries.values()], others };
}

/** Checks all entries and prepares them for running, or gives every problem of every kind. */
export function prepareEntries<App>(options: RegistryOptions<App>): RegistryResult {
  const { kinds, app, holdsSecret = () => false } = options;
  const entries = withDerived(kinds, options.entries);
  const ofKind = ({ kind }: { readonly kind: string }) => entries.filter((entry) => entry.kind === kind);
  const problems = [...problemsOfPlugins(options, entries), ...kinds.flatMap((kind) => kind.check(ofKind(kind), app))];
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

/** A review of the manifest has to see all that a plugin brings, also what follows from its entries. */
function problemsOfPlugins<App>(
  { kinds, manifests = new Map() }: RegistryOptions<App>,
  entries: readonly RegistryEntry[],
): EntryProblem[] {
  const owners = [...new Set([...entries.map(({ owner }) => owner), ...manifests.keys()])];
  return owners
    .filter((owner) => owner !== "app")
    .flatMap((owner) =>
      kinds.flatMap((kind) => {
        const own = entries.filter((entry) => entry.owner === owner && entry.kind === kind.kind);
        return kind.fromPlugins
          ? differencesIn(kind, owner, own, manifests.get(owner)?.get(kind.kind))
          : own.map((entry) => onlyFromApp(entry));
      }),
    );
}

const onlyFromApp = ({ kind, name, owner, file }: RegistryEntry): EntryProblem => ({
  code: "plugin.manifest_mismatch",
  message: `The plugin ${safeText(owner)} brings the ${kind} ${safeValue(name)}. Only the app itself can have one.`,
  where: [safeText(file)],
  fix: "take it out of the plugin, and write it in the app if the app needs it.",
});

function differencesIn<App>(
  kind: EntryKind<unknown, unknown, App>,
  owner: string,
  entries: readonly RegistryEntry[],
  stated: ReadonlyMap<string, Readonly<Record<string, unknown>>> = new Map(),
): EntryProblem[] {
  const inCode = new Map(entries.map((entry) => [entry.name, entry]));
  const names = [...new Set([...inCode.keys(), ...stated.keys()])].sort();
  return names.flatMap((name) => {
    const entry = inCode.get(name);
    const inManifest = stated.get(name);
    if (entry !== undefined && isDeepStrictEqual(inManifest, kind.manifest(entry))) {
      return [];
    }
    return [differenceAt({ kind: kind.kind, name, owner, isInManifest: inManifest !== undefined }, entry)];
  });
}

function differenceAt(
  {
    kind,
    name,
    owner,
    isInManifest,
  }: Pick<RegistryEntry, "kind" | "name" | "owner"> & {
    readonly isInManifest: boolean;
  },
  entry: RegistryEntry | undefined,
): EntryProblem {
  const [plugin, which] = [safeText(owner), `the ${kind} ${safeValue(name)}`];
  const both = `The code of ${plugin} and its manifest do not say the same about ${which}.`;
  const onlyCode = `The code of ${plugin} has ${which}, and its manifest does not name it.`;
  const onlyManifest = `The manifest of ${plugin} names ${which}, and its code does not have it.`;
  return {
    code: "plugin.manifest_mismatch",
    message: entry === undefined ? onlyManifest : isInManifest ? both : onlyCode,
    where: [entry === undefined ? `${plugin}: plugin.manifest.json` : safeText(entry.file)],
    fix: `if the plugin is yours, write in the manifest what the code has. Otherwise tell its author.`,
  };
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
