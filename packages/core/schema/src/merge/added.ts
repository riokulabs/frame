// Fields that a plugin adds to the collection of somebody else: which collection takes them, and how (RFC 49 rules 2 to 4,
// 7, 8, 11 and 13).
import { shownPath, shownValue } from "../shown.ts";
import {
  type AddedField,
  type AddedIndex,
  type AdditionFile,
  type CollectionFile,
  configPath,
  coreMember,
} from "./collection-file.ts";
import { type At, compareFiles, compareTexts, type Found } from "./found.ts";

/** From all plugins together, in one collection. */
const mostAdded = 20;
/** More than this no app can allow (RFC 49 rule 14). */
const mostAllowed = 100;

/** The name in the model. Nothing else puts the two together. */
export const addedName = (key: string, name: string): string => `${key}_${name}`;

/** A key has no underscore, and neither has the name of a field in a file. So there is one way to take it apart. */
export function partsOfAdded(name: string): { readonly key: string; readonly own: string } | undefined {
  const at = name.indexOf("_");
  return at === -1 ? undefined : { key: name.slice(0, at), own: name.slice(at + 1) };
}

/** Each collection with what plugins add to it. An addition that no collection can take is left to `checkAdditions`. */
export function withAdditions(files: readonly CollectionFile[], additions: readonly AdditionFile[]): CollectionFile[] {
  const byTarget = Map.groupBy(additions, ({ content }) => content.extends);
  return files.map((file) => {
    const all = byTarget.get(file.content.name)?.filter(({ owner }) => owner !== "app" && owner !== file.owner) ?? [];
    if (all.length === 0) {
      return file;
    }
    // Two collections with one name are refused. The first takes the fields, so that they are not reported twice.
    byTarget.delete(file.content.name);
    const fields = all.flatMap(fieldsIn).sort((a, b) => compareTexts(a.name, b.name));
    const indexes = all.toSorted((a, b) => compareTexts(a.owner, b.owner)).flatMap(indexesIn);
    return { ...file, added: { fields, indexes } };
  });
}

const fieldsIn = (file: AdditionFile): AddedField[] =>
  file.content.fields.map((content, index) => ({
    ...{ owner: file.owner, name: addedName(file.owner, content.name), content },
    ...{ file, place: ["fields", index] },
  }));

/** What plugins add, in the order of the files and of the text. In `added`, it is in the order of the names. */
export const addedAsWritten = ({ added }: CollectionFile): AddedField[] =>
  (added?.fields ?? []).toSorted(
    (a, b) => compareFiles(a.file, b.file) || Number(a.place.at(-1)) - Number(b.place.at(-1)),
  );

/** A name in an index means a field of the file first, and then one of the collection (rule 7). */
function indexesIn(file: AdditionFile): AddedIndex[] {
  const own = new Set(file.content.fields.map(({ name }) => name));
  return (file.content.indexes ?? []).map((written, index) => ({
    ...{ owner: file.owner, written, file, place: ["indexes", index] },
    names: written.map((name) => (own.has(name) ? addedName(file.owner, name) : name)),
  }));
}

/** `files` are the collections, with or without what is added to them. */
export const checkAdditions = (files: readonly CollectionFile[], additions: readonly AdditionFile[]): Found[] => [
  ...twice(additions),
  ...additions.flatMap((addition) => whyClosed(addition, files)),
  ...files.flatMap(tooMany),
];

function twice(additions: readonly AdditionFile[]): Found[] {
  const same = Map.groupBy(additions, ({ owner, content }) => JSON.stringify([owner, content.extends]));
  return [...same.values()].flatMap((files) => {
    const [first, ...others] = files.map((file): At => ({ file, place: ["extends"] }));
    if (first === undefined || others.length === 0) {
      return [];
    }
    const message = `${files.length} files of the plugin add fields to ${shownValue(files[0]?.content.extends)}.`;
    return [
      { code: "schema.duplicate_name", where: [first, ...others], message, fix: "put the fields into one file." },
    ];
  });
}

/** Whether somebody else has such a collection, and lets others add to it. */
function whyClosed(file: AdditionFile, files: readonly CollectionFile[]): Found[] {
  const { extends: name } = file.content;
  const refuse = (code: Found["code"], message: string, fix: string): Found[] => [
    { code, where: [{ file, place: ["extends"] }], message, fix },
  ];
  const shown = shownValue(name);
  if (file.plugin === undefined) {
    const message = `The app has this file, and only a plugin adds fields to ${shown} with a file of its own.`;
    return refuse("schema.wrong_owner", message, "write the fields into the file of the collection.");
  }
  const plugin = shownPath(file.plugin);
  const target = files.find(({ content }) => content.name === name);
  if (target === undefined && name !== coreMember.name) {
    const message = `${plugin} adds fields to ${shown}, and no collection has this name.`;
    return refuse("schema.unknown_collection", message, "enable the plugin that brings it, or correct the name.");
  }
  if (target?.owner === file.owner) {
    const message = `${shown} is a collection of ${plugin} itself.`;
    return refuse("schema.wrong_owner", message, "write the fields into the file of the collection.");
  }
  const { mode = "normal", extendable = mode === "normal" } = target?.content ?? { extendable: false };
  if (extendable) {
    return [];
  }
  const reason =
    target === undefined
      ? "it belongs to the framework"
      : mode === "append-only"
        ? "it is append-only"
        : 'its file says "extendable": false';
  const message = `${plugin} cannot add fields to ${shown}: ${reason}.`;
  const open = mode === "normal" && target !== undefined ? ', or have "extendable": false taken out' : "";
  return refuse("schema.closed_collection", message, `disable the plugin${open}.`);
}

/** The package of each plugin that adds to the collection, with the number of its fields. In a model, that is its key. */
export function addingTo({ added }: CollectionFile): { readonly name: string; readonly count: number }[] {
  const byPlugin = Map.groupBy(added?.fields ?? [], ({ file, owner }) => file.plugin ?? owner);
  return [...byPlugin]
    .map(([name, fields]) => ({ name, count: fields.length }))
    .sort((a, b) => compareTexts(a.name, b.name));
}

/** Such as "@kite/csat adds 12, and @kite/nps adds 9". */
export const shownAdding = (file: CollectionFile): string =>
  addingTo(file)
    .map(({ name, count }) => `${shownPath(name)} adds ${count}`)
    .join(", and ");

/** The plugins as places. A model names none. */
export const placesOfAdding = ({ added }: CollectionFile): { readonly plugin: string }[] =>
  [...new Set(added?.fields.flatMap(({ file }) => file.plugin ?? []))].sort(compareTexts).map((plugin) => ({ plugin }));

function tooMany(file: CollectionFile): Found[] {
  const count = file.added?.fields.length ?? 0;
  if (count <= mostAdded) {
    return [];
  }
  const name = shownValue(file.content.name);
  const message = `${name} gets ${count} fields from plugins, and at most ${mostAdded} are allowed: ${shownAdding(file)}.`;
  const allow =
    count > mostAllowed
      ? "."
      : `, or allow more with "addedFields": { ${name}: ${count} } in ${configPath}. ` +
        "Lists of this collection can then become several times slower.";
  const where: Found["where"] = [{ file, place: [] }, ...placesOfAdding(file)];
  return [{ code: "schema.too_many_fields", where, message, fix: `disable one of these plugins${allow}` }];
}
