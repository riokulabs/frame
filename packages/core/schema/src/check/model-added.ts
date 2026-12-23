// The fields that plugins added to a collection of a model: they stand behind those of its owner, and are checked as in the
// file of their plugin (RFC 49 rules 5, 8 and 11).
import type { JsonPlace } from "@unpublished/contracts";
import { type AddedField, type CollectionFile, partsOfAdded, type Source } from "../merge/merge.ts";
import { checkAddedField } from "./addition.ts";
import { isFieldEntry } from "./field.ts";
import type { FileCheck } from "./file-check.ts";
import { isAdded, isAddedName, ownerOf } from "./from-model.ts";
import { hasForm } from "./names.ts";

type Content = Readonly<Record<string, unknown>>;

export const canBeInIndex = (name: unknown): boolean => hasForm("field", name) || isAddedName(name);

const listIn = (content: Content, key: string): readonly unknown[] => {
  const list = content[key];
  return Array.isArray(list) ? list : [];
};

/** The keys of the plugins whose fields stand in this index. */
const pluginsIn = (index: unknown): string[] => [
  ...new Set(
    (Array.isArray(index) ? index : []).flatMap((name) => (isAddedName(name) ? (partsOfAdded(name)?.key ?? []) : [])),
  ),
];

/** `content` is what `contentFrom` made of `value`. */
export function checkAdded(check: FileCheck, value: Content, content: Content): void {
  const refuseOrder = (place: JsonPlace, what: string) => {
    const message = `This ${what} belongs to the owner of the collection, and one that a plugin added stands before it.`;
    check.refuse("schema.invalid_value", [place], message, "write what plugins added behind all others.");
  };
  let isBehind = false;
  const fields = listIn(content, "fields");
  const owner = ownerOf(value);
  for (const [index, field] of listIn(value, "fields").entries()) {
    const place = ["fields", index];
    const entry = fields[index];
    if (!isFieldEntry(field) || !isFieldEntry(entry)) {
      continue;
    }
    if (isAdded(field, owner)) {
      // With a wrong owner, it can be one of the others.
      isBehind ||= !check.isClosed([...place, "owner"]);
      checkAddedField(check, { place, value: entry });
    } else if (isBehind) {
      refuseOrder(place, "field");
    }
  }
  isBehind = false;
  for (const [index, names] of listIn(content, "indexes").entries()) {
    const keys = pluginsIn(names);
    if (keys.length > 1) {
      const message = "This index names fields of more than one plugin. Nobody could have written it.";
      check.refuse("schema.invalid_value", [["indexes", index]], message, "take it out.");
    } else if (keys.length === 1) {
      isBehind = true;
    } else if (isBehind) {
      refuseOrder(["indexes", index], "index");
    }
  }
}

interface FromModel {
  readonly owner: string;
  readonly path: string;
  readonly value: Content;
  readonly content: Content;
}

/** The file that the owner could have written, with what plugins add to it. Every place is that in the model. */
export function fileFrom({ owner, path, value, content }: FromModel): CollectionFile {
  const written = content as unknown as CollectionFile["content"];
  const source: Source = { owner, path, content };
  const added = written.fields.flatMap((field, index): AddedField[] => {
    const { owner: plugin, name } = listIn(value, "fields")[index] as { owner: string; name: string };
    return plugin === owner ? [] : [{ owner: plugin, name, content: field, file: source, place: ["fields", index] }];
  });
  const all = (written.indexes ?? []).map((names, index) => ({ names, plugin: pluginsIn(names)[0], index }));
  const indexes = all.flatMap(({ names, plugin, index }) =>
    plugin === undefined ? [] : [{ owner: plugin, written: names, names, file: source, place: ["indexes", index] }],
  );
  // They stand behind the others, so none of the others changes its place.
  const own = {
    ...written,
    fields: written.fields.slice(0, written.fields.length - added.length),
    ...(written.indexes === undefined ? {} : { indexes: written.indexes.slice(0, all.length - indexes.length) }),
  };
  const inOrder = <T extends { readonly name: string }>(some: readonly T[]) =>
    some.toSorted((a, b) => (a.name < b.name ? -1 : 1));
  const byPlugin = indexes.toSorted((a, b) => Number(a.owner > b.owner) - Number(a.owner < b.owner));
  return {
    owner,
    path,
    content: own,
    ...(added.length === 0 ? {} : { added: { fields: inOrder(added), indexes: byPlugin } }),
  };
}
