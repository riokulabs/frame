// Checks that whatever points to a field or a collection points to one that can stand there (RFC 13 rules 46 to 50
// and 86, RFC 49 rules 5 and 7).
import type { JsonPlace } from "@unpublished/contracts";
import type { Field, SystemField } from "../model.ts";
import { columnNames } from "../names/names.ts";
import { listOf, shownValue } from "../shown.ts";
import type { CollectionFile, FieldContent, RelationContent, Source, Targets } from "./collection-file.ts";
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

interface Around {
  readonly targets: Targets;
  /** Their names, for a message. */
  readonly collections: string;
}
type Report = (code: Found["code"], place: JsonPlace, message: string, fix: string) => void;

export function checkReferences(files: readonly CollectionFile[], targets: Targets): Found[] {
  const found: Found[] = [];
  const collections = listOf([...targets.keys()].sort());
  for (const file of files) {
    const reportAt =
      (from: Source): Report =>
      (code, place, message, fix) =>
        found.push({ code, where: [{ file: from, place }], message, fix });
    const report = reportAt(file);
    checkFieldNames(file, report);
    for (const [index, field] of file.content.fields.entries()) {
      if (field.type === "relation") {
        checkRelation(file, field, ["fields", index], { targets, collections }, report);
      }
    }
    checkAdded(file, { targets, collections }, reportAt);
  }
  return found;
}

/** Why the title and an index cannot name it, if it has no column (rule 86). */
const elsewhere = (field: FieldContent) =>
  field.type === "file" ? "its files do not stand in the record" : "it points to several records";

/** `title`, the indexes and each `require` name fields of the same file. */
function checkFieldNames({ content }: CollectionFile, report: Report): void {
  const { title, fields, indexes = [] } = content;
  const byName = new Map(fields.map((field) => [field.name, field]));
  const { refuseUnknown, refuseType } = refusalsFor([...byName.keys()], report);
  const titled = title === undefined ? undefined : byName.get(title);
  if (title !== undefined && titled === undefined) {
    refuseUnknown(["title"], title);
  } else if (titled !== undefined && columnNames(titled).length === 0) {
    refuseType(["title"], `${shownValue(title)} cannot be the title: ${elsewhere(titled)}.`);
  }
  for (const [place, name] of entriesOf(["indexes"], indexes)) {
    checkInIndex(place, name, byName.get(name), { refuseUnknown, refuseType });
  }
  for (const [place, name] of fields.flatMap(requiredIn)) {
    const type = byName.get(name)?.type;
    if (type === undefined) {
      refuseUnknown(place, name);
    } else if (notRequired.includes(type)) {
      const reason = `it is a field of the type "${type}", which nobody can fill in`;
      refuseType(place, `${shownValue(name)} cannot be required: ${reason}.`);
    }
  }
}

interface Refusals {
  readonly refuseUnknown: (place: JsonPlace, name: string, also?: string) => void;
  readonly refuseType: (place: JsonPlace, message: string) => void;
}

/** `names` are those that can be written there. */
function refusalsFor(names: readonly string[], report: Report): Refusals {
  const none = names.length === 0;
  const there = none ? "It has none." : `These are its fields: ${listOf(names)}.`;
  return {
    refuseUnknown(place, name, also = "") {
      const message = `${shownValue(name)} is no field of this collection. ${there}${also}`;
      const fix = none ? "write the name of a field, or add this one." : "write one of these.";
      report("schema.unknown_field", place, message, fix);
    },
    refuseType: (place, message) =>
      report("schema.invalid_value", place, message, "take it out, or name another field."),
  };
}

function checkInIndex(place: JsonPlace, name: string, field: FieldContent | undefined, refusals: Refusals): void {
  const { refuseUnknown, refuseType } = refusals;
  if (field === undefined && !isSystemField(name)) {
    refuseUnknown(place, name, ` An index may also name ${listOf(systemFields)}.`);
  } else if (field !== undefined && notInIndex.includes(field.type)) {
    refuseType(place, `${shownValue(name)} cannot stand in an index: it is a field of the type "${field.type}".`);
  } else if (field !== undefined && columnNames(field).length === 0) {
    refuseType(place, `${shownValue(name)} cannot stand in an index: ${elsewhere(field)}.`);
  }
}

/** What a plugin adds: where its relations lead, and what stands in its indexes (RFC 49 rules 5 and 7). */
function checkAdded(file: CollectionFile, around: Around, reportAt: (from: Source) => Report): void {
  const { fields, indexes } = file.added ?? { fields: [], indexes: [] };
  for (const { content, place, file: from } of fields) {
    if (content.type === "relation" && !checkRelation(file, content, place, around, reportAt(from))) {
      checkUnlink(content, place, around, reportAt(from));
    }
  }
  const byName = new Map([
    ...file.content.fields.map((field) => [field.name, field] as const),
    ...fields.map(({ name, content }) => [name, content] as const),
  ]);
  const ofPlugins = new Set(fields.map(({ name }) => name));
  for (const { names, written, owner, place, file: from } of indexes) {
    const report = reportAt(from);
    const added = fields.filter((one) => one.owner === owner).map(({ content }) => content.name);
    const known = [...new Set([...added, ...file.content.fields.map(({ name }) => name)])];
    for (const [at, name] of names.entries()) {
      checkInIndex([...place, at], written[at] ?? name, byName.get(name), refusalsFor(known, report));
    }
    const isKnown = names.every((name) => byName.has(name) || isSystemField(name));
    if (isKnown && !names.some((name) => ofPlugins.has(name))) {
      const message =
        "This index names no field that the plugin adds. An index of other fields belongs to their owner.";
      report("schema.invalid_addition", place, message, "take it out, or name a field of this file too.");
    }
  }
}

/** Such a relation may neither delete a record of somebody else nor keep another one from being deleted. */
function checkUnlink(
  { target, onDelete }: RelationContent,
  place: JsonPlace,
  { targets }: Around,
  report: Report,
): void {
  if (onDelete === "unlink" || targets.get(target)?.scope !== "workspace") {
    return;
  }
  const is = onDelete === undefined ? 'has no "onDelete", which means "restrict"' : `has ${shownValue(onDelete)}`;
  const message = `This relation to ${shownValue(target)} ${is}. A relation that a plugin adds can only have "unlink".`;
  const at = onDelete === undefined ? place : [...place, "onDelete"];
  report("schema.invalid_addition", at, message, 'write "onDelete": "unlink".');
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

/** Whether something is reported. */
function checkRelation(
  { content }: CollectionFile,
  { target: name, onDelete }: RelationContent,
  place: JsonPlace,
  { targets, collections }: Around,
  report: Report,
): boolean {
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
  } else {
    return false;
  }
  return true;
}
