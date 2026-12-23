// Checks one field of a collection (RFC 13 rules 14 to 17, 21, 22, 24, 28, 78 and 89). Its default: see default.ts.
import type { JsonPlace } from "@unpublished/contracts";
import { listOf, shownValue } from "../shown.ts";
import { checkDefault } from "./default.ts";
import { fieldTypes, laterTypes, option, type Setting } from "./field-types.ts";
import type { FileCheck } from "./file-check.ts";
import { checkId, checkName, formOf, idFormOf } from "./names.ts";

export type Mode = "normal" | "append-only";

export interface FieldEntry {
  readonly place: JsonPlace;
  readonly value: Readonly<Record<string, unknown>>;
}

const types = [...fieldTypes.keys(), "state"];

const needed = {
  id: idFormOf("fld"),
  name: formOf("field"),
  type: `one of these: ${listOf(types)}`,
};

/** `mode` is that of the collection. */
export function checkField(file: FileCheck, field: FieldEntry, mode: Mode): void {
  const { place, value } = field;
  const has = (key: string) => Object.hasOwn(value, key) && !file.isClosed([...place, key]);
  if (has("id")) {
    checkId(file, [...place, "id"], "fld", value.id);
  }
  if (has("name")) {
    checkName(file, [...place, "name"], "field", value.name);
  }
  if (has("type") && !types.includes(value.type)) {
    const reason = laterTypes.includes(value.type)
      ? "is not yet a type that a file can describe"
      : "is no type of a field";
    const message = `${shownValue(value.type)} ${reason}. These are the types: ${listOf(types)}.`;
    file.refuse("schema.invalid_value", [[...place, "type"]], message, "write one of these.");
  }
  // The rest of a state field is checked in state.ts.
  if (has("type") && value.type !== "state") {
    checkSettings(file, field, mode);
  } else {
    file.need(place, value, needed);
  }
}

const wordsOf = (settings: Readonly<Record<string, Setting>>) =>
  Object.fromEntries(Object.entries(settings).map(([key, { allowed }]) => [key, allowed]));

function checkSettings(file: FileCheck, { place, value }: FieldEntry, mode: Mode): void {
  const type = fieldTypes.get(value.type);
  if (type === undefined) {
    return;
  }
  const settings = { ...type.needed, ...type.optional };
  const keys = { needed: { ...needed, ...wordsOf(type.needed) }, optional: wordsOf(type.optional) };
  const usable = new Set<string>();
  for (const key of file.keysOf(place, value, keys)) {
    const setting = settings[key];
    if (setting !== undefined && checkValueAt(file, [...place, key], value[key], setting)) {
      usable.add(key);
    }
  }
  if (usable.has("options") && !checkOptions(file, [...place, "options"], value.options as unknown[])) {
    usable.delete("options");
  }
  checkPairs(file, { place, value }, usable, mode);
  const isRight = (key: string) => usable.has(key) && !file.isClosed([...place, key]);
  const given = Object.keys(settings).filter((key) => Object.hasOwn(value, key));
  if (usable.has("default") && [...Object.keys(type.needed), ...given].every(isRight)) {
    checkDefault(file, place, value);
  }
}

function checkValueAt(file: FileCheck, place: JsonPlace, value: unknown, { allowed, isAllowed }: Setting): boolean {
  if (isAllowed(value)) {
    return true;
  }
  const message = `${shownValue(value)} cannot stand here. It has to be ${allowed}.`;
  file.refuse("schema.invalid_value", [place], message, "write such a value.");
  return false;
}

/** Whether all of them are right. */
function checkOptions(file: FileCheck, place: JsonPlace, options: readonly unknown[]): boolean {
  const entries = options.map((value, index) => ({ place: [...place, index], value }));
  file.refuseTwice(entries);
  for (const entry of entries.filter((one) => !file.isClosed(one.place))) {
    checkValueAt(file, entry.place, entry.value, option);
  }
  return entries.every((entry) => !file.isClosed(entry.place));
}

/** Settings that do not fit together, or not to the collection. Each of them is right by itself. */
function checkPairs(file: FileCheck, { place, value }: FieldEntry, usable: ReadonlySet<string>, mode: Mode): void {
  const refuse = (key: string, reason: string, fix: string) =>
    file.refuse(
      "schema.invalid_value",
      [[...place, key]],
      `${shownValue(value[key])} cannot stand here: ${reason}`,
      fix,
    );
  const { min, max, precision, scale } = value;
  if (usable.has("min") && usable.has("max") && Number(min) > Number(max)) {
    refuse("max", `it is below "min", which is ${min}.`, 'raise "max", or lower "min".');
  }
  if (usable.has("precision") && usable.has("scale") && Number(scale) > Number(precision)) {
    refuse("scale", `it is above "precision", which is ${precision}.`, 'lower "scale", or raise "precision".');
  }
  const isToMany = usable.has("many") && value.many === true;
  if (isToMany) {
    for (const [key, refused] of Object.entries({ required: true, unique: true, onDelete: "cascade" })) {
      if (usable.has(key) && value[key] === refused) {
        const fix = key === "onDelete" ? 'write "restrict".' : "take it out, or write false.";
        refuse(key, `a relation with "many" cannot have it.`, fix);
      }
    }
    refuse("many", "a relation to many records is not yet possible.", "take it out, or write false.");
  }
  if (usable.has("onDelete") && value.onDelete === "unlink") {
    if (mode === "append-only") {
      refuse(
        "onDelete",
        "a record of an append-only collection never changes.",
        isToMany ? 'write "restrict".' : 'write "restrict" or "cascade".',
      );
    } else if (!isToMany && usable.has("required") && value.required === true) {
      refuse("onDelete", "the relation is required, so it cannot be emptied.", 'write "restrict" or "cascade".');
    }
  }
}
