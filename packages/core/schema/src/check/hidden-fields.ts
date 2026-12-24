// Checks the fields that a disabled plugin left in the collections of others (RFC 49 rules 5, 8 and 21).
import type { Json, JsonPlace } from "@unpublished/contracts";
import { findBetween, problemsFrom, type Target, targetsIn } from "../merge/merge.ts";
import type { Collection, Field, Ref } from "../model.ts";
import type { SchemaProblem } from "../problem.ts";
import { shownValue } from "../shown.ts";
import { isObject, isRef, keyOf, refForm } from "./from-model.ts";
import { type Entry, placed, readEntries } from "./model-collections.ts";
import { modelPlace } from "./model-place.ts";

/** A field that a plugin added and that nobody sees while it is disabled. The collection is one of somebody else. */
export interface HiddenField {
  readonly collection: Ref;
  readonly field: Field;
}

const listName = "hiddenFields";

/** `entries` are the collections of the model and the further ones, which are right already. */
export function checkHiddenFields(hidden: readonly Json[], entries: readonly Entry[]): readonly SchemaProblem[] {
  const holders = new Map(entries.map(({ value }) => [keyOf(value as Collection), value as Collection]));
  const forms = hidden.flatMap((one, at) => problemOfForm(one, [listName, at], holders));
  if (forms.length > 0) {
    return forms;
  }
  const alone = hidden.map((one, at) => aloneIn(one as unknown as HiddenField, [listName, at], holders));
  const all = [...entries, ...alone];
  const { files, missing, problems } = readEntries(all);
  if (problems.length > 0) {
    return problems.map(atField);
  }
  const targets = new Map<string, Target>([
    ...targetsIn(files.slice(0, entries.length).map(({ file }) => file)),
    ...missing,
  ]);
  const between = files.slice(entries.length).flatMap(({ file }) => findBetween([file], targets));
  return problemsFrom(between).map((one) => atField(placed(one, all)));
}

/** The collection with nothing but this field, so that every rule for a field that a plugin added holds for it too. */
function aloneIn(
  { collection, field }: HiddenField,
  place: JsonPlace,
  holders: ReadonlyMap<string, Collection>,
): Entry {
  const { title: _, takes: __, ...holder } = holders.get(keyOf(collection)) as Collection;
  return { isFurther: true, place, value: { ...holder, fields: [field], indexes: [], pointedAtBy: [] } };
}

const atField = (problem: SchemaProblem): SchemaProblem => ({
  ...problem,
  where: problem.where.map(({ place = "", ...others }) => ({
    ...others,
    place: place.replace(/^(hiddenFields\[\d+\])\.fields\[0\]/, "$1.field"),
  })),
});

function problemOfForm(value: Json, place: JsonPlace, holders: ReadonlyMap<string, Collection>): SchemaProblem[] {
  const refuse = (code: SchemaProblem["code"], at: JsonPlace, message: string, fix: string): SchemaProblem[] => [
    { code, message, where: [{ place: modelPlace([...place, ...at]) }], fix },
  ];
  const isEntry = isObject(value) && Object.keys(value).sort().join() === "collection,field";
  if (!isEntry || !isObject(value.field)) {
    const message = `${shownValue(value)} is no hidden field. That is an object with "collection" and "field".`;
    return refuse("schema.invalid_value", [], message, "write such an object.");
  }
  const { collection, field } = value;
  if (!isRef(collection) || Object.keys(collection).length !== 2) {
    const message = `${shownValue(collection)} is not ${refForm}.`;
    return refuse("schema.invalid_value", ["collection"], message, "write such an object.");
  }
  if (!holders.has(keyOf(collection))) {
    const message = `${shownValue(collection.id)} of ${shownValue(collection.owner)} is no collection here.`;
    const fix = "write the owner and ID of a collection of the model or of a further one.";
    return refuse("schema.unknown_collection", ["collection"], message, fix);
  }
  if (typeof field.owner !== "string" || field.owner === collection.owner) {
    const message = `${shownValue(field.owner)} cannot stand here. It has to be the key of the plugin that added the field.`;
    return refuse("schema.invalid_value", ["field", "owner"], message, "write this key.");
  }
  return [];
}
