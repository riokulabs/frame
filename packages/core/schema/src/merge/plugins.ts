// What the schema files of plugins have to keep to, beside the rules for every file (RFC 13 rules 34 to 38 and 43).
import type { SchemaProblem } from "../problem.ts";
import { shownPath, shownValue } from "../shown.ts";
import type { ReadOutcome } from "../version.ts";
import { type CollectionFile, filesOf, manifestPath, type Source } from "./collection-file.ts";
import { type At, compareTexts, type Found } from "./found.ts";

/** An enabled plugin. Its key was checked before: no two have the same, and none has that of the app or the core. */
export interface PluginSchema {
  /** The name of its package. */
  readonly name: string;
  readonly key: string;
  /** `schema` as the manifest has it. */
  readonly schema: unknown;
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

export const filesOfPlugins = (plugins: readonly PluginSchema[]): CollectionFile[] =>
  plugins.flatMap(({ name, key, read }) => (read.ok ? filesOf(key, read.version, name) : []));

/** `files` are those of the app and of all `plugins`. */
export function checkPlugins(files: readonly CollectionFile[], plugins: readonly PluginSchema[]): Found[] {
  const byOwner = Map.groupBy(files, ({ owner }) => owner);
  return [
    ...files.flatMap(wrongOwner),
    ...plugins.flatMap((plugin) => mismatches(plugin, byOwner.get(plugin.key) ?? [])),
    ...takenKeys(byOwner.get("app") ?? [], plugins),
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

/** Compares the list in the manifest with the files (rule 36). */
function mismatches({ name, key, schema = [] }: PluginSchema, files: readonly CollectionFile[]): Found[] {
  const manifest: Source = { owner: key, plugin: name, path: manifestPath, content: { schema } };
  // Most plugins are first written by whoever writes the app, so the fix speaks to the author as well.
  const mismatch = (where: Found["where"], message: string, repair: string): Found => ({
    ...{ code: "schema.manifest_mismatch", where, message },
    fix: `if the plugin is yours, ${repair}. Otherwise tell its author.`,
  });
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
  const inFiles = Map.groupBy(files, ({ content }) => content.name);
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
