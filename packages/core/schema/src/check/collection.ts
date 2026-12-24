// Checks what one schema file says about its collection (RFC 13 rules 14, 15, 24 and 28).
import type { JsonPlace } from "@unpublished/contracts";
import { shownValue } from "../shown.ts";
import { checkField, type FieldEntry, isFieldEntry, type Mode } from "./field.ts";
import type { FileCheck, Keys } from "./file-check.ts";
import { checkId, checkName, formOf, hasForm, idFormOf } from "./names.ts";
import { checkStates } from "./state.ts";
import { checkTakes, mostTakes } from "./takes.ts";

const mostInIndex = 8;

const keys: Keys = {
  needed: {
    format: "1",
    id: idFormOf("col"),
    name: formOf("collection"),
    plural: formOf("plural"),
    scope: '"workspace" or "global"',
    fields: "a list of fields",
  },
  optional: {
    title: "the name of a field",
    mode: '"normal" or "append-only"',
    extendable: "true or false",
    indexes: "a list of indexes",
    takes: `a list of 1 to ${mostTakes} entries, each with "id" and "thing"`,
  },
};
const allowed: Record<string, (value: unknown) => boolean> = {
  scope: (value) => value === "workspace" || value === "global",
  mode: (value) => value === "normal" || value === "append-only",
  extendable: (value) => typeof value === "boolean",
  // Whether there is such a field is known only when the files are merged.
  title: (value) => hasForm("field", value),
  fields: Array.isArray,
  indexes: Array.isArray,
  takes: (value) => Array.isArray(value) && value.length > 0 && value.length <= mostTakes,
};

const isField = (name: unknown) => hasForm("field", name);

/**
 * `content` is what stands in the file, with a format that can be read. `canBeInIndex` is the form of a name in an index:
 * in a model, that can also be a field of a plugin.
 */
export function checkCollection(
  file: FileCheck,
  content: Readonly<Record<string, unknown>>,
  canBeInIndex: (name: unknown) => boolean = isField,
): void {
  const found = new Set(file.keysOf([], content, keys));
  for (const [key, isAllowed] of Object.entries(allowed)) {
    if (found.has(key) && !isAllowed(content[key])) {
      const message = `${shownValue(content[key])} cannot stand here. It has to be ${{ ...keys.needed, ...keys.optional }[key]}.`;
      file.refuse("schema.invalid_value", [[key]], message, "write such a value.");
      found.delete(key);
    }
  }
  if (found.has("id")) {
    checkId(file, ["id"], "col", content.id);
  }
  for (const kind of ["name", "plural"] as const) {
    if (found.has(kind)) {
      checkName(file, [kind], kind === "name" ? "collection" : "plural", content[kind]);
    }
  }
  const mode: Mode = found.has("mode") && content.mode === "append-only" ? "append-only" : "normal";
  if (mode === "append-only" && found.has("extendable") && content.extendable === true) {
    const message = "true cannot stand here: a plugin cannot add fields to a collection that is append-only.";
    file.refuse("schema.invalid_value", [["extendable"]], message, "write false, or take it out.");
  }
  if (found.has("fields")) {
    checkFields(file, content.fields as unknown[], mode);
  }
  if (found.has("indexes")) {
    checkIndexes(file, content.indexes as unknown[], canBeInIndex);
  }
  if (found.has("takes")) {
    checkTakes(file, content.takes as unknown[]);
  }
}

export function checkFields(file: FileCheck, fields: readonly unknown[], mode: Mode): void {
  const entries: FieldEntry[] = [];
  for (const [index, value] of fields.entries()) {
    const place = ["fields", index];
    if (isFieldEntry(value)) {
      entries.push({ place, value });
    } else {
      const message = `${shownValue(value)} is no field. A field is an object with "id", "name" and "type".`;
      file.refuse("schema.invalid_value", [place], message, "write such an object.");
    }
  }
  for (const entry of entries) {
    checkField(file, entry, mode);
  }
  const isState = ({ place, value }: FieldEntry) => value.type === "state" && !file.isClosed([...place, "type"]);
  checkStates(file, entries.filter(isState), mode);
}

const entriesOf = (place: JsonPlace, values: readonly unknown[]) =>
  values.map((value, index) => ({ place: [...place, index], value }));

export function checkIndexes(
  file: FileCheck,
  indexes: readonly unknown[],
  canBeInIndex: (name: unknown) => boolean = isField,
): void {
  const entries = entriesOf(["indexes"], indexes);
  file.refuseTwice(entries);
  for (const { place, value } of entries.filter((entry) => !file.isClosed(entry.place))) {
    if (!Array.isArray(value) || value.length === 0 || value.length > mostInIndex) {
      const shown = Array.isArray(value) ? `A list of ${value.length} names` : shownValue(value);
      const message = `${shown} cannot be an index. An index is a list of 1 to ${mostInIndex} names of fields.`;
      file.refuse("schema.invalid_value", [place], message, "write such a list.");
      continue;
    }
    const names = entriesOf(place, value);
    file.refuseTwice(names);
    for (const name of names.filter((entry) => !file.isClosed(entry.place) && !canBeInIndex(entry.value))) {
      const message = `${shownValue(name.value)} cannot be the name of a field. That is ${formOf("field")}.`;
      file.refuse("schema.invalid_value", [name.place], message, "write the name of a field.");
    }
  }
}
