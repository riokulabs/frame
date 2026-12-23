// Checks one field of a collection (RFC 13 rules 16 and 17). Its settings are not checked yet.
import type { JsonPlace } from "@unpublished/contracts";
import { listOf, shownValue } from "../shown.ts";
import type { FileCheck } from "./file-check.ts";
import { checkId, checkName, formOf, idFormOf } from "./names.ts";

export type Mode = "normal" | "append-only";

export interface FieldEntry {
  readonly place: JsonPlace;
  readonly value: Readonly<Record<string, unknown>>;
}

const types = [
  ...["string", "text", "integer", "decimal", "bigint", "float", "number", "boolean", "date", "time", "datetime"],
  ...["zonedDatetime", "period", "money", "enum", "relation", "state"],
];

const needed = {
  id: idFormOf("fld"),
  name: formOf("field"),
  type: `one of these: ${listOf(types)}`,
};

/** `mode` is that of the collection. */
export function checkField(file: FileCheck, { place, value }: FieldEntry, _mode: Mode): void {
  file.need(place, value, needed);
  const has = (key: string) => Object.hasOwn(value, key) && !file.isClosed([...place, key]);
  if (has("id")) {
    checkId(file, [...place, "id"], "fld", value.id);
  }
  if (has("name")) {
    checkName(file, [...place, "name"], "field", value.name);
  }
  if (has("type") && !types.includes(value.type as string)) {
    const message = `${shownValue(value.type)} is no type of a field, or not yet. These are the types: ${listOf(types)}.`;
    file.refuse("schema.invalid_value", [[...place, "type"]], message, "write one of these.");
  }
}
