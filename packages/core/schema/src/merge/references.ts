// Checks that whatever points to a field or a collection points to one that can stand there (RFC 13 rules 46 to 50).
import type { JsonPlace } from "@unpublished/contracts";
import type { Field, SystemField } from "../model.ts";
import { listOf, shownValue } from "../shown.ts";
import type { CollectionFile, FieldContent, RelationContent, Targets } from "./collection-file.ts";
import type { Found } from "./found.ts";

const systemFields: readonly string[] = [
  "id",
  "version",
  "createdAt",
  "createdBy",
  "updatedAt",
  "updatedBy",
] satisfies SystemField[];
export const isSystemField = (name: string): name is SystemField => systemFields.includes(name);

const notInIndex: readonly Field["type"][] = ["text", "money", "period", "zonedDatetime"];
/** A person cannot fill these in. */
const notRequired: readonly Field["type"][] = ["number", "state"];

type Report = (code: Found["code"], place: JsonPlace, message: string, fix: string) => void;

export function checkReferences(files: readonly CollectionFile[], targets: Targets): Found[] {
  const found: Found[] = [];
  const collections = listOf([...targets.keys()].sort());
  for (const file of files) {
    const report: Report = (code, place, message, fix) => found.push({ code, where: [{ file, place }], message, fix });
    checkFieldNames(file, report);
    for (const [index, field] of file.content.fields.entries()) {
      if (field.type === "relation") {
        checkRelation(file, field, ["fields", index], { targets, collections }, report);
      }
    }
  }
  return found;
}

/** `title`, the indexes and each `require` name fields of the same file. */
function checkFieldNames({ content }: CollectionFile, report: Report): void {
  const { title, fields, indexes = [] } = content;
  const types = new Map(fields.map(({ name, type }) => [name, type]));
  const none = types.size === 0;
  const there = none ? "It has none." : `These are its fields: ${listOf([...types.keys()])}.`;
  const refuseUnknown = (place: JsonPlace, name: string, also = "") => {
    const message = `${shownValue(name)} is no field of this collection. ${there}${also}`;
    const fix = none ? "write the name of a field, or add this one." : "write one of these.";
    report("schema.unknown_field", place, message, fix);
  };
  const refuseType = (place: JsonPlace, message: string) =>
    report("schema.invalid_value", place, message, "take it out, or name another field.");

  if (title !== undefined && !types.has(title)) {
    refuseUnknown(["title"], title);
  }
  for (const [place, name] of entriesOf(["indexes"], indexes)) {
    const type = types.get(name);
    if (type === undefined && !isSystemField(name)) {
      refuseUnknown(place, name, ` An index may also name ${listOf(systemFields)}.`);
    } else if (type !== undefined && notInIndex.includes(type)) {
      refuseType(place, `${shownValue(name)} cannot stand in an index: it is a field of the type "${type}".`);
    }
  }
  for (const [place, name] of fields.flatMap(requiredIn)) {
    const type = types.get(name);
    if (type === undefined) {
      refuseUnknown(place, name);
    } else if (notRequired.includes(type)) {
      const reason = `it is a field of the type "${type}", which nobody can fill in`;
      refuseType(place, `${shownValue(name)} cannot be required: ${reason}.`);
    }
  }
}

/** Each name in these lists, with its place. */
const entriesOf = (place: JsonPlace, lists: readonly (readonly string[])[]): [JsonPlace, string][] =>
  lists.flatMap((list, index) => list.map((name, at): [JsonPlace, string] => [[...place, index, at], name]));

const requiredIn = (field: FieldContent, index: number): [JsonPlace, string][] =>
  field.type !== "state"
    ? []
    : field.transitions.flatMap(({ require = [] }, at) =>
        require.map((name, entry): [JsonPlace, string] => [
          ["fields", index, "transitions", at, "require", entry],
          name,
        ]),
      );

function checkRelation(
  { content }: CollectionFile,
  { target: name, onDelete }: RelationContent,
  place: JsonPlace,
  { targets, collections }: { targets: Targets; collections: string },
  report: Report,
): void {
  const target = targets.get(name);
  const at = [...place, "target"];
  if (target === undefined) {
    const message = `${shownValue(name)} is no collection. These are the collections: ${collections}.`;
    report("schema.unknown_collection", at, message, "write one of these, or enable the plugin that brings it.");
  } else if (content.scope === "global" && target.scope === "workspace") {
    const message = `${shownValue(content.name)} is global and cannot point to ${shownValue(name)}, which belongs to a workspace.`;
    report("schema.invalid_target", at, message, "give both the same scope, or turn the relation around.");
  } else if (target.scope === "global" && onDelete !== undefined) {
    const message = `${shownValue(onDelete)} cannot stand here: ${shownValue(name)} is global, and deleting its records never changes others.`;
    report("schema.invalid_value", [...place, "onDelete"], message, 'take "onDelete" out.');
  }
}
