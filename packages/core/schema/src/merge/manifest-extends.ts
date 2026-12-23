// Compares `extends` in the manifest of a plugin with its files (RFC 49 rule 6).
import { shownValue } from "../shown.ts";
import { type AdditionFile, manifestPath, type Source } from "./collection-file.ts";
import type { At, Found } from "./found.ts";

type Lists = Readonly<Record<string, readonly string[]>>;
type Mismatch = (where: Found["where"], message: string, repair: string) => Found;

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isLists = (value: unknown): value is Lists =>
  isObject(value) &&
  Object.values(value).every((list) => Array.isArray(list) && list.every((name) => typeof name === "string"));

const inManifest = `"extends" in ${manifestPath}`;

/** `given` is what the manifest has, and `files` are those of the plugin that add fields. */
export function extendsMismatches(
  manifest: Source,
  given: unknown = {},
  files: readonly AdditionFile[],
  mismatch: Mismatch,
): Found[] {
  if (!isLists(given)) {
    const message = `"extends" has to name collections, each with the list of the fields that the plugin adds. This is ${shownValue(given)}.`;
    const repair = `write ${inManifest} as an object, such as { "ticket": ["score"] }`;
    return [mismatch([{ file: manifest, place: ["extends"] }], message, repair)];
  }
  const byTarget = Map.groupBy(files, ({ content }) => content.extends);
  return [
    ...Object.entries(given).flatMap(([target, listed]) =>
      onlyListed(manifest, target, listed, byTarget.get(target), mismatch),
    ),
    ...[...byTarget].flatMap(([target, same]) =>
      onlyInFiles(target, Object.hasOwn(given, target) ? given[target] : undefined, same, mismatch),
    ),
  ];
}

function onlyListed(
  manifest: Source,
  target: string,
  listed: readonly string[],
  files: readonly AdditionFile[] | undefined,
  mismatch: Mismatch,
): Found[] {
  const at = (...inside: number[]): At => ({ file: manifest, place: ["extends", target, ...inside] });
  const shown = shownValue(target);
  if (files === undefined) {
    const message = `The manifest says that the plugin adds fields to ${shown}, but no file of the plugin does.`;
    return [mismatch([at()], message, `take ${shown} out of ${inManifest}, or write its file in schema/`)];
  }
  const inFiles = new Set(files.flatMap(({ content }) => content.fields.map(({ name }) => name)));
  return listed.flatMap((name, index) => {
    const field = shownValue(name);
    if (listed.indexOf(name) !== index) {
      const message = `"extends" names the field ${field} of ${shown} more than once.`;
      return mismatch([at(index)], message, `name it only once in ${inManifest}`);
    }
    if (inFiles.has(name)) {
      return [];
    }
    const message = `The manifest says that the plugin adds the field ${field} to ${shown}, but its file does not.`;
    return mismatch([at(index)], message, `take ${field} out of ${inManifest}, or add it to the file`);
  });
}

function onlyInFiles(
  target: string,
  listed: readonly string[] | undefined,
  files: readonly AdditionFile[],
  mismatch: Mismatch,
): Found[] {
  const shown = shownValue(target);
  const [first, ...others] = files.map((file): At => ({ file, place: ["extends"] }));
  if (listed === undefined && first !== undefined) {
    const message = `The manifest of the plugin does not say that it adds fields to ${shown}.`;
    return [mismatch([first, ...others], message, `add ${shown} with the names of the fields to ${inManifest}`)];
  }
  const known = new Set(listed);
  return files.flatMap((file) =>
    file.content.fields.flatMap(({ name }, index) => {
      const message = `The manifest of the plugin does not say that it adds the field ${shownValue(name)} to ${shown}.`;
      const repair = `add ${shownValue(name)} to ${shown} in ${inManifest}`;
      return known.has(name) ? [] : mismatch([{ file, place: ["fields", index, "name"] }], message, repair);
    }),
  );
}
