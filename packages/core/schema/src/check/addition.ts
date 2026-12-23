// Checks a file that adds fields to the collection of somebody else, and what such a field may be (RFC 49 rules 1 and 5).
import { shownValue } from "../shown.ts";
import { checkFields, checkIndexes } from "./collection.ts";
import { type FieldEntry, isFieldEntry } from "./field.ts";
import { target } from "./field-types.ts";
import type { FileCheck, Keys } from "./file-check.ts";

const keys: Keys = {
  needed: { format: "1", extends: target.allowed, fields: "a list of fields" },
  optional: { indexes: "a list of indexes" },
};
const isAllowed: Readonly<Record<string, (value: unknown) => boolean>> = {
  // Whether there is such a collection is known only when the files are merged.
  extends: target.isAllowed,
  fields: Array.isArray,
  indexes: Array.isArray,
};

/** `content` is what stands in the file, with a format that can be read. */
export function checkAddition(file: FileCheck, content: Readonly<Record<string, unknown>>): void {
  const found = new Set(file.keysOf([], content, keys));
  for (const [key, isRight] of Object.entries(isAllowed)) {
    if (found.has(key) && !isRight(content[key])) {
      const message = `${shownValue(content[key])} cannot stand here. It has to be ${{ ...keys.needed, ...keys.optional }[key]}.`;
      file.refuse("schema.invalid_value", [[key]], message, "write such a value.");
      found.delete(key);
    }
  }
  if (found.has("fields")) {
    for (const [index, value] of (content.fields as unknown[]).entries()) {
      if (isFieldEntry(value)) {
        checkAddedField(file, { place: ["fields", index], value });
      }
    }
    checkFields(file, content.fields as unknown[], "normal");
  }
  if (found.has("indexes")) {
    checkIndexes(file, content.indexes as unknown[]);
  }
}

const refusedTypes: ReadonlyMap<unknown, string> = new Map([
  ["state", "its states could lock a record of somebody else"],
  ["number", "records that exist already would have none"],
  ["total", "its entries belong to the owner of the record"],
]);

/** Before the other checks of the field, so that they pass over what is refused here. */
export function checkAddedField(file: FileCheck, { place, value }: FieldEntry): void {
  const reason = refusedTypes.get(value.type);
  if (reason !== undefined) {
    const message = `A plugin cannot add a field of the type ${shownValue(value.type)}: ${reason}.`;
    const fix = "use a collection of the plugin with a relation to the record.";
    file.refuse("schema.invalid_addition", [[...place, "type"]], message, fix);
    return;
  }
  if (value.required === true) {
    const message = "A field that a plugin adds cannot be required: without the plugin, nobody could save a record.";
    file.refuse("schema.required_addition", [[...place, "required"]], message, "take it out, or write false.");
  }
  if (value.unique === true && Object.hasOwn(value, "default")) {
    const message =
      'A field that a plugin adds cannot have "unique" and "default": the second record could not be saved.';
    file.refuse("schema.invalid_addition", [[...place, "default"]], message, "take one of them out.");
  }
}
