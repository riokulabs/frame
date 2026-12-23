// Checks the fields in the input and the output of a definition (RFC 14 rules 6 to 8 and 59 to 61).
import { type CatalogField, isUsedByJavaScript } from "@unpublished/contracts";
import { checkValue, fieldTypes, isFieldOfFramework, option, type ValueShape } from "@unpublished/schema";
import { isPlain } from "../plain-object.ts";
import { inside, isWord, type Place } from "./place.ts";
import { entriesOf, type Form, type Forms, hasForm, type Report, readList, readObject } from "./read-object.ts";

export interface ReadField {
  readonly place: Place;
  readonly field: CatalogField;
}
type Side = "input" | "output";
type Settings = ReadonlyMap<string, unknown>;

export const isReserved = (name: string): boolean => isUsedByJavaScript(name) || isFieldOfFramework(name);
/** The rules of S-020 for the names of fields. */
export const isFieldName = (name: string): boolean => isWord(name) && !isReserved(name);
export const chooseAnother = "choose another name";
export const fieldNameForm =
  "at most 40 letters and digits that begin with a small letter, and no name that the framework or JavaScript uses";

/** What a schema file allows for this setting (S-020). Only the words are those of a definition. */
const asInSchema = (type: string, name: string): Form["fits"] => {
  const { needed, optional } = fieldTypes.get(type) ?? { needed: {}, optional: {} };
  const setting = needed[name] ?? optional[name];
  if (setting === undefined) {
    throw new TypeError(`A field of the type ${type} has no setting ${name}.`);
  }
  return setting.isAllowed;
};
const safeInteger = "a whole number in the safe range of JavaScript";
const trueOrFalse: Form = { expected: "true or false", fits: (value) => typeof value === "boolean" };
const collection: Form = {
  expected: "the name of a collection",
  isNeeded: true,
  fits: (value) => typeof value === "string",
};

/** What limits the values, by type. */
const limits = {
  string: { max: { expected: "a whole number from 1 to 512", fits: asInSchema("string", "max") } },
  integer: {
    min: { expected: safeInteger, fits: asInSchema("integer", "min") },
    max: { expected: safeInteger, fits: asInSchema("integer", "max") },
  },
  decimal: {
    precision: { expected: "a whole number from 1 to 38", isNeeded: true, fits: asInSchema("decimal", "precision") },
    scale: { expected: "a whole number from 0 to precision", isNeeded: true, fits: asInSchema("decimal", "scale") },
  },
  enum: {
    options: {
      expected: "a list of at least one text",
      isNeeded: true,
      fits: asInSchema("enum", "options"),
    },
  },
  ...{ text: {}, float: {}, bigint: {}, boolean: {}, date: {}, time: {}, datetime: {} },
  ...{ money: {}, zonedDatetime: {}, period: {} },
} satisfies Partial<Record<CatalogField["type"], Forms>>;
type Limited = keyof typeof limits;
const isLimited = (type: string): type is Limited => Object.hasOwn(limits, type);

const stateField: Form = {
  expected: 'a collection, a dot and a state field, such as "ticket.status"',
  isNeeded: true,
  fits: (value) => typeof value === "string" && /^.+\.[^.]+$/s.test(value),
};
const onlyTrue: Form = { expected: "true, or leave it out", fits: (value) => value === true };
/** It is checked after the limits, because it depends on them. */
const anyDefault: Form = { expected: "a value of this field", fits: () => true };

/** The settings of each type, on each side. */
function settingForms(side: Side, type: string): Forms | undefined {
  if (type === "id") {
    return { collection, ...(side === "input" ? { target: onlyTrue, asRole: onlyTrue } : {}), required: trueOrFalse };
  }
  if (isLimited(type)) {
    return { ...limits[type], required: trueOrFalse, ...(side === "input" ? { default: anyDefault } : {}) };
  }
  if (side === "output" && (type === "number" || type === "state")) {
    return { ...(type === "state" ? { field: stateField } : {}), required: trueOrFalse };
  }
  return undefined;
}
const typesOf = (side: Side) => [...Object.keys(limits), "id", ...(side === "output" ? ["number", "state"] : [])];

/** The fields without a mistake, by their names and in their order. */
export function readFields(report: Report, side: Side, place: Place, value: object): Map<string, ReadField> {
  const entries = entriesOf(value) ?? new Map<string, unknown>();
  const names = [...entries.keys()];
  const fields = new Map<string, ReadField>();
  for (const [name, entry] of entries) {
    const at = inside(place, name, names);
    if (hasGoodName(report, side, at, name)) {
      const field = readField(report, side, at, entry);
      if (field !== undefined) {
        fields.set(name, { place: at, field });
      }
    }
  }
  return fields;
}

function hasGoodName(report: Report, side: Side, place: Place, name: string): boolean {
  if (isFieldName(name) || name === "id" || (name === "version" && side === "output")) {
    return true;
  }
  if (side === "input" && isFieldOfFramework(name)) {
    report.refuse(place, "belongs to the framework", chooseAnother, "action.reserved_name");
  } else if (isReserved(name)) {
    report.refuse(place, "is a reserved name", chooseAnother);
  } else {
    report.refuse(place, "has a name that cannot stand here", `write ${fieldNameForm}`);
  }
  return false;
}

function readField(report: Report, side: Side, place: Place, value: unknown): CatalogField | undefined {
  const shape = { expected: "a field, such as text({ required: true })", fits: isPlain };
  if (!hasForm(report, place, value, shape)) {
    return undefined;
  }
  const given = entriesOf(value)?.get("type");
  if (side === "input" && (given === "state" || given === "number")) {
    const instead =
      given === "state" ? "to ask for one of several texts, write choice({ options: [...] })" : "write integer()";
    report.refuse(place, `is a ${given}, and that can only stand in an output`, `take it out, or ${instead}`);
    return undefined;
  }
  const isType = (type: unknown) => typeof type === "string" && settingForms(side, type) !== undefined;
  const parts = readObject(report, place, value as object, {
    type: { expected: `one of these: ${typesOf(side).join(", ")}`, isNeeded: true, fits: isType },
    settings: { expected: "an object with the settings", isNeeded: true, fits: isPlain },
    filled: trueOrFalse, // Only the compiler needs it.
  });
  const [type, written] = [parts.get("type") as CatalogField["type"] | undefined, parts.get("settings")];
  const forms = type === undefined ? undefined : settingForms(side, type);
  if (type === undefined || written === undefined || forms === undefined) {
    return undefined;
  }
  // A setting stands in its place without the word "settings", such as input.body.max.
  const settings = readObject(report, place, written as object, forms);
  const present = entriesOf(written) ?? new Map<string, unknown>();
  const isBroken =
    isLimited(type) &&
    Object.entries<Form>(limits[type]).some(
      ([name, { isNeeded }]) => (isNeeded || present.has(name)) && !settings.has(name),
    );
  return isLimited(type) ? limitedField(report, side, place, type, settings, isBroken) : linkField(type, settings);
}

const linkField = (type: CatalogField["type"], settings: Settings): CatalogField => ({
  type,
  settings: Object.fromEntries([...settings].filter(([name]) => name !== "required")),
  required: settings.get("required") === true || settings.has("target"),
  nullable: false,
  notEmpty: false,
});

/** `isBroken`: a limit is missing or has a wrong form. */
function limitedField(
  report: Report,
  side: Side,
  place: Place,
  type: Limited,
  settings: Settings,
  isBroken: boolean,
): CatalogField {
  const isRequired = settings.get("required") === true;
  const notEmpty = side === "input" && isRequired && (type === "string" || type === "text");
  const limiting = readLimits(report, place, type, settings);
  const given = settings.get("default");
  const fallback =
    given === undefined || limiting === undefined || isBroken
      ? undefined
      : readDefault(report, inside(place, "default", Object.keys(settingForms(side, type) ?? {})), given, {
          shape: { type, ...limiting },
          notEmpty,
        });
  return {
    type,
    settings: { ...limiting, ...(fallback === undefined ? {} : { default: fallback }) },
    required: isRequired && given === undefined,
    nullable: false,
    notEmpty,
  };
}

/** With what counts when nothing is written. Undefined if two do not fit together, or an option is wrong. */
function readLimits(report: Report, place: Place, type: Limited, settings: Settings) {
  const before = report.found.length;
  const names = Object.keys(limits[type]);
  const at = (name: string) => inside(place, name, names);
  const [min, max, precision, scale] = ["min", "max", "precision", "scale"].map(
    (name) => settings.get(name) as number | undefined,
  );
  if (min !== undefined && max !== undefined && min > max) {
    report.refuse(at("max"), "is below min", "write a number that is not below min");
  }
  if (precision !== undefined && scale !== undefined && scale > precision) {
    report.refuse(at("scale"), "is above precision", "write a whole number from 0 to precision");
  }
  const given = settings.get("options") as readonly unknown[] | undefined;
  const options = given === undefined ? undefined : readOptions(report, at("options"), given);
  if (report.found.length > before) {
    return undefined;
  }
  const values = { min, max: max ?? (type === "string" ? 512 : undefined), precision, scale, options };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Omit<
    ValueShape,
    "type"
  >;
}

function readOptions(report: Report, place: Place, given: readonly unknown[]): string[] {
  const seen = new Set<unknown>();
  const fits = (value: unknown): value is string => {
    const isNew = !seen.has(value);
    seen.add(value);
    return isNew && typeof value === "string" && option.isAllowed(value);
  };
  const expected = "a text of 1 to 64 characters in the form NFC that stands nowhere else in this list";
  return readList(report, place, given, { expected, fits }).filter((option) => option !== undefined);
}

function readDefault(
  report: Report,
  place: Place,
  given: unknown,
  { shape, notEmpty }: { readonly shape: ValueShape; readonly notEmpty: boolean },
): unknown {
  const outcome = checkValue(shape, given);
  if (!outcome.ok) {
    report.refuse(place, "is no value of this field", `write ${outcome.faults.join("; ")}`);
  } else if (notEmpty && outcome.value === "") {
    report.refuse(place, "is empty, and the field is required", "write a text that is not empty");
  } else {
    return outcome.value;
  }
  return undefined;
}
