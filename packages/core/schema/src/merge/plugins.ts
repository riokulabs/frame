// What the schema files of plugins have to keep to, beside the rules for every file (RFC 13 rules 34 to 38, 43 and 90).
import type { SchemaProblem } from "../problem.ts";
import { listOf, shownPath, shownValue } from "../shown.ts";
import type { ReadOutcome } from "../version.ts";
import {
  type AdditionFile,
  type CollectionFile,
  configPath,
  filesOf,
  manifestPath,
  type SchemaFile,
  type Source,
  type Targets,
  targetsIn,
} from "./collection-file.ts";
import { type At, compareTexts, type Found } from "./found.ts";
import { extendsMismatches } from "./manifest-extends.ts";

/** An enabled plugin. Its key was checked before: no two have the same, and none has that of the app or the core. */
export interface PluginSchema {
  /** The name of its package. */
  readonly name: string;
  readonly key: string;
  /** `schema` as the manifest has it. */
  readonly schema: unknown;
  /** `extends` as the manifest has it: the fields that it adds, by the name of the collection (RFC 49 rule 6). */
  readonly extends?: unknown;
  /** The collections of others whose records it may keep from being deleted, as the app says for its package. */
  readonly mayHold?: readonly string[];
  readonly read: ReadOutcome;
}

/** What was wrong when their files were read, or undefined when every plugin has a version (rule 34). */
export function problemsOfReading(plugins: readonly PluginSchema[]): SchemaProblem[] | undefined {
  if (plugins.every(({ read }) => read.ok)) {
    return undefined;
  }
  return plugins
    .toSorted((a, b) => compareTexts(a.name, b.name))
    .flatMap(({ name, read }) => (read.ok ? [] : read.problems.map((problem) => ofPlugin(name, problem))));
}

const ofPlugin = (name: string, problem: SchemaProblem): SchemaProblem => ({
  ...problem,
  where: problem.where.map((at) => ({ plugin: shownPath(name), ...at })),
});

export const filesOfPlugins = (plugins: readonly PluginSchema[]): SchemaFile[] =>
  plugins.flatMap(({ name, key, read }) => (read.ok ? filesOf(key, read.version, name) : []));

/** `files` are the collections of the app and of all `plugins`. */
export function checkPlugins(
  files: readonly CollectionFile[],
  additions: readonly AdditionFile[],
  plugins: readonly PluginSchema[],
): Found[] {
  const byOwner = Map.groupBy(files, ({ owner }) => owner);
  const targets = targetsIn(files);
  const along = waysAlong(files);
  return [
    ...files.flatMap(wrongOwner),
    ...plugins.flatMap((plugin) => mismatches(plugin, byOwner.get(plugin.key) ?? [])),
    ...plugins.flatMap((plugin) =>
      extendsMismatches(
        manifestOf(plugin),
        plugin.extends,
        additions.filter(({ owner }) => owner === plugin.key),
        mismatch,
      ),
    ),
    ...takenKeys(byOwner.get("app") ?? [], plugins),
    ...plugins.flatMap((plugin) => holding(plugin, byOwner.get(plugin.key) ?? [], targets, along)),
    ...unknownHeld(plugins, targets),
  ];
}

/** The name of a collection says whose it is (rule 38). */
function wrongOwner(file: CollectionFile): Found[] {
  const { name } = file.content;
  const dot = name.indexOf(".");
  const key = dot === -1 ? undefined : name.slice(0, dot);
  if (key === (file.plugin === undefined ? undefined : file.owner)) {
    return [];
  }
  const owner = key === undefined ? "the app" : `a plugin with the key ${shownValue(key)}`;
  return [
    {
      code: "schema.wrong_owner",
      where: [{ file, place: ["name"] }],
      message: `${shownValue(name)} would be a collection of ${owner}.`,
      fix:
        file.plugin === undefined
          ? "write a name without a dot."
          : `begin the name with ${shownValue(`${file.owner}.`)}.`,
    },
  ];
}

const manifestOf = ({ name, key, schema = [], extends: added = {} }: PluginSchema): Source => ({
  owner: key,
  plugin: name,
  path: manifestPath,
  content: { schema, extends: added },
});

/** Most plugins are first written by whoever writes the app, so the fix speaks to the author as well. */
const mismatch = (where: Found["where"], message: string, repair: string): Found => ({
  ...{ code: "schema.manifest_mismatch", where, message },
  fix: `if the plugin is yours, ${repair}. Otherwise tell its author.`,
});

/** Compares the list in the manifest with the files (rule 36). */
function mismatches(plugin: PluginSchema, files: readonly CollectionFile[]): Found[] {
  const { key, schema = [] } = plugin;
  const manifest = manifestOf(plugin);
  const inManifest = `"schema" in ${manifestPath}`;
  if (!isListOfTexts(schema)) {
    const message = `"schema" has to be a list of the names of the plugin's collections. This is ${shownValue(schema)}.`;
    const repair = `write ${inManifest} as a list, such as [${shownValue(`${key}.survey`)}]`;
    return [mismatch([{ file: manifest, place: ["schema"] }], message, repair)];
  }
  const seen = new Set<string>();
  const twice = schema.find((listed) => seen.size === seen.add(listed).size);
  if (twice !== undefined) {
    const message = `"schema" names ${shownValue(twice)} more than once.`;
    const repair = `name ${shownValue(twice)} only once in ${inManifest}`;
    return [mismatch([{ file: manifest, place: ["schema"] }], message, repair)];
  }
  // One that `wrongOwner` refuses counts by the name that it asks for, so that the author does not read two names.
  const inFiles = Map.groupBy(files, (file) => {
    const { name: given } = file.content;
    const isRight = seen.has(given) || wrongOwner(file).length === 0;
    return isRight ? given : `${key}.${given.slice(given.indexOf(".") + 1)}`;
  });
  const onlyListed = schema.flatMap((listed, index) =>
    inFiles.has(listed)
      ? []
      : mismatch(
          [{ file: manifest, place: ["schema", index] }],
          `The manifest names the collection ${shownValue(listed)}, but no file of the plugin describes it.`,
          `take ${shownValue(listed)} out of ${inManifest}, or write its file in schema/`,
        ),
  );
  const onlyInFiles = [...inFiles].flatMap(([collection, same]) => {
    const [first, ...others] = same.map((file): At => ({ file, place: ["name"] }));
    return first === undefined || seen.has(collection)
      ? []
      : mismatch(
          [first, ...others],
          `The manifest of the plugin does not name the collection ${shownValue(collection)}.`,
          `add ${shownValue(collection)} to ${inManifest}`,
        );
  });
  return [...onlyListed, ...onlyInFiles];
}

const isListOfTexts = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** The key of a plugin stands in names and addresses where the app's own could stand too (rule 43). */
function takenKeys(files: readonly CollectionFile[], plugins: readonly PluginSchema[]): Found[] {
  // As the keys stand in the file, so the places are in the order of the text.
  const names = files.flatMap((file) =>
    Object.entries(file.content)
      .filter(([key]) => key === "name" || key === "plural")
      .map(([key, name]) => ({ name, at: { file, place: [key] } satisfies At })),
  );
  const byName = Map.groupBy(names, ({ name }) => name);
  return plugins.flatMap(({ name, key }) => {
    const [first, ...others] = (byName.get(key) ?? []).map(({ at }) => at);
    if (first === undefined) {
      return [];
    }
    const where: Found["where"] = [first, ...others, { plugin: name }];
    const message = `${shownValue(key)} is a name in the app and the key of a plugin. Nobody could tell them apart.`;
    return [{ code: "schema.duplicate_name", where, message, fix: "choose another name in the app." }];
  });
}

/** For a collection, all that its records are deleted with, itself first. Each has the shortest way to it. */
type Along = (name: string) => ReadonlyMap<string, readonly string[]>;

function waysAlong(files: readonly CollectionFile[]): Along {
  const next = new Map(
    files.map(({ content: { name, fields } }) => [
      name,
      fields.flatMap((field) => (field.type === "relation" && field.onDelete === "cascade" ? [field.target] : [])),
    ]),
  );
  const known = new Map<string, ReadonlyMap<string, readonly string[]>>();
  return (name) => {
    const before = known.get(name);
    if (before !== undefined) {
      return before;
    }
    const ways = new Map<string, readonly string[]>([[name, [name]]]);
    // The loop also reaches what is added to the map meanwhile.
    for (const [from, way] of ways) {
      for (const to of next.get(from) ?? []) {
        if (!ways.has(to)) {
          ways.set(to, [...way, to]);
        }
      }
    }
    known.set(name, ways);
    return ways;
  };
}

/** Something that keeps a record of the collection `held` from being deleted. */
interface Hold {
  readonly at: At;
  readonly held: string;
  readonly message: string;
  readonly repair: string;
}

function holdsIn(file: CollectionFile, targets: Targets): Hold[] {
  const from = file.content.name;
  return file.content.fields.flatMap((field, index): Hold[] => {
    if (field.type === "state") {
      return field.states.flatMap(({ name, effects = [] }, position) => {
        const effect = effects.indexOf("locked");
        const at: At = { file, place: ["fields", index, "states", position, "effects", effect] };
        const message = `A record of ${shownValue(from)} in the state ${shownValue(name)} is locked, so it cannot be deleted`;
        return effect === -1 ? [] : [{ at, held: from, message, repair: 'take "locked" out' }];
      });
    }
    // Deleting a global record never asks who points to it.
    const isHold = field.type === "relation" && (field.onDelete ?? "restrict") === "restrict";
    if (!isHold || (targets.get(field.target)?.scope ?? "global") === "global") {
      return [];
    }
    const message =
      `${shownValue(field.name)} of ${shownValue(from)} would keep each record of ${shownValue(field.target)} ` +
      "that it points to from being deleted";
    const repair = `write ${field.required === true ? '"cascade"' : '"cascade" or "unlink"'}`;
    return [{ at: { file, place: ["fields", index, "onDelete"] }, held: field.target, message, repair }];
  });
}

/** Each hold of a plugin on records of somebody else, also on those that `held` is deleted with, without a yes of the app. */
function holding(
  { name, key, mayHold = [] }: PluginSchema,
  files: readonly CollectionFile[],
  targets: Targets,
  along: Along,
): Found[] {
  const ownerOf = (collection: string) => targets.get(collection)?.ref.owner;
  const needsYes = (collection: string) =>
    ownerOf(collection) !== undefined && ownerOf(collection) !== key && !mayHold.includes(collection);
  return files
    .flatMap((file) => holdsIn(file, targets))
    .flatMap(({ at, held, message, repair }) =>
      [...along(held)]
        // What the app deletes together with its own records is for the app to know.
        .filter(([other]) => other === held || (ownerOf(held) !== "app" && ownerOf(other) !== ownerOf(held)))
        .filter(([other]) => needsYes(other))
        .map(([other, way]): Found => {
          const refused = `, and the app does not let ${shownPath(name)} do that.`;
          const also =
            `. That record is deleted together with its record of ${shownValue(other)}, so it would hold that one too` +
            `${refused} This is the way: ${listOf(way)}.`;
          return {
            ...{ code: "schema.needs_yes", where: [at], message: message + (other === held ? refused : also) },
            fix:
              `if you want this, add ${shownValue(other)} to mayHold[${shownValue(name)}] in ${configPath}. ` +
              `Otherwise tell the author of the plugin to ${repair}.`,
          };
        }),
    );
}

/** The names in `mayHold` that are no collection. Those of a plugin that is not enabled do not get here. */
function unknownHeld(plugins: readonly PluginSchema[], targets: Targets): Found[] {
  const lists = plugins
    .toSorted((a, b) => compareTexts(a.name, b.name))
    .map(({ name, mayHold = [] }) => [name, mayHold] as const);
  const file: Source = { owner: "app", path: configPath, content: { mayHold: Object.fromEntries(lists) } };
  const collections = listOf([...targets.keys()].sort(compareTexts));
  return lists.flatMap(([name, mayHold]) =>
    [...mayHold.entries()]
      .filter(([, held]) => !targets.has(held))
      .map(([index, held]) => ({
        code: "schema.unknown_collection",
        where: [{ file, place: ["mayHold", name, index] }],
        message:
          `The app lets ${shownPath(name)} hold back ${shownValue(held)}, and no collection has this name. ` +
          `These are the collections: ${collections}.`,
        fix: "write one of these, or take it out.",
      })),
  );
}
