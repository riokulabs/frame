/// <reference lib="esnext.temporal" />
// What a new record is made from, or what a change gives: the values, checked, and for a new record what stands in the
// fields that were left out (RFC 24 rules 20, 22, 23, 26 and 57).
import { fold } from "@unpublished/conditions";
import { AmountError, amountFor, type RecordValues, safeText } from "@unpublished/contracts";
import { type Collection, checkValue, entriesOf, type Field, nameIn } from "@unpublished/schema";
import { notYet, RaisedDataError } from "../error.ts";
import { checkSeveral } from "./several-links.ts";

type OfType<T extends Field["type"]> = Extract<Field, { type: T }>;
type ValueField = Exclude<Field, OfType<"relation" | "file" | "number" | "state">>;

/** One field of a new record. Its value has the form in which a reader gets it, and that of a state is its ID. */
export interface Filled {
  readonly name: string;
  readonly field: Field;
  readonly value: unknown;
  /** Somebody chose this value. One that is the default of the field is what everybody gets who gives none. */
  readonly isGiven: boolean;
  /** Of a field with several links: the targets that somebody named, whatever becomes of them. */
  readonly named?: readonly string[];
}
export interface Content {
  /** Absent: the record gets a new one. */
  readonly id?: string;
  readonly filled: readonly Filled[];
}

/** Who gives the values. */
interface Source {
  /** Only from code whose action declares what it writes. */
  readonly isFromCode?: boolean;
  /** Whether they may read this field, so that a refusal may name it. */
  readonly isReadable?: (field: Field) => boolean;
}

/** Only the fields that were given. A value that is the default of its field is given like any other. */
export function changeOf(
  collection: Collection,
  given: RecordValues,
  { isFromCode = false, isReadable }: Source = {},
): readonly Filled[] {
  const entries = entriesOf(given);
  if (entries === undefined) {
    throw new RaisedDataError("input.invalid", "Expected: an object with the fields that change.");
  }
  const fields = new Map(collection.fields.map((field) => [nameIn(collection, field), field]));
  if (isFromCode) {
    refuseOwn(collection, entries);
  }
  const faults = new Map<string, string>();
  const filled: Filled[] = [];
  for (const [name, value] of entries) {
    const field = fields.get(name);
    if (field === undefined) {
      faults.set(name, "no field with this name");
    } else if (value !== undefined && !(field.type === "relation" && !("many" in field) && isUnavailable(value))) {
      const read = checkedSeat(collection, readField(field, calculated(name, field, value, isReadable), true), field);
      if ("fault" in read) {
        faults.set(name, read.fault);
      } else {
        filled.push({ name, field, value: read.value, isGiven: true });
      }
    }
  }
  refuseFaults(faults);
  const later = filled.find(({ field: { type } }) => type === "file");
  if (later !== undefined) {
    notYet(`a new value in ${later.name}, because nothing tests yet what it points to`);
  }
  return filled;
}

/** Its definition says that an action writes the record, and nothing can say that it writes one of these (rule 20). */
function refuseOwn(collection: Collection, given: ReadonlyMap<string, unknown>): void {
  for (const field of collection.fields) {
    const name = nameIn(collection, field);
    if ((field.type === "state" || field.type === "number") && given.get(name) !== undefined) {
      const how = field.type === "state" ? "It changes only by its transitions." : "It is counted.";
      throw new RaisedDataError("action.undeclared", `Code gives a value for ${collection.name}.${name}. ${how}`);
    }
  }
}

export function refuseFaults(faults: ReadonlyMap<string, string>): void {
  if (faults.size > 0) {
    // One that is a whole sentence already stands as it is.
    const sentenceOf = (one: string) => (/^[A-Z]/.test(one) ? one : `Expected: ${one}.`);
    const text = [...faults].map(([name, one]) => `${safeText(name)}: ${sentenceOf(one)}`).join(" ");
    throw new RaisedDataError("input.invalid", text, [...faults.keys()]);
  }
}

/** Names all faults at once, and shows no value. */
export function contentOf(
  collection: Collection,
  given: RecordValues,
  { isFromCode = false, isReadable }: Source = {},
): Content {
  const entries = entriesOf(given);
  if (entries === undefined) {
    throw new RaisedDataError("input.invalid", "Expected: an object with the fields of the record.");
  }
  if (isFromCode) {
    refuseOwn(collection, entries);
  }
  const names = new Set(["id", ...collection.fields.map((field) => nameIn(collection, field))]);
  const faults = new Map<string, string>();
  for (const name of entries.keys()) {
    if (!names.has(name)) {
      faults.set(name, "no field with this name");
    }
  }
  const id = entries.get("id");
  const wrongId = id === undefined ? undefined : faultOf({ type: "id" }, id);
  if (wrongId !== undefined) {
    faults.set("id", wrongId);
  }
  const filled = collection.fields.map((field): Filled => {
    const name = nameIn(collection, field);
    const read = checkedSeat(
      collection,
      readField(field, calculated(name, field, entries.get(name), isReadable), false),
      field,
    );
    if ("fault" in read) {
      faults.set(name, read.fault);
    }
    return { name, field, value: null, isGiven: false, ...("value" in read ? read : {}) };
  });
  refuseFaults(faults);
  refuseLater(filled, entries);
  return { filled, ...(id === undefined ? {} : { id: String(id) }) };
}

/** An amount that code has calculated, as it will stand there. The message is for the report, and the names are for whoever asked. */
function calculated(name: string, field: Field, value: unknown, isReadable: Source["isReadable"]): unknown {
  try {
    return amountFor(field, value);
  } catch (error) {
    if (!(error instanceof AmountError)) {
      throw error;
    }
    const fields = isReadable?.(field) === true ? [name] : [];
    throw new AmountError(error.code, `${safeText(name)}: ${error.message}`, { places: error.places, fields });
  }
}

type Read = { readonly value: unknown; readonly isGiven: boolean } | { readonly fault: string };

function readField(field: Field, given: unknown, hasRecord: boolean): Read {
  switch (field.type) {
    case "state":
      // Otherwise a new record could begin in a state that somebody has to approve.
      return given === undefined
        ? { value: field.initial.id, isGiven: false }
        : { fault: "no value, only its actions" };
    case "number":
      return given === undefined ? { value: null, isGiven: false } : { fault: "no value, it is counted" };
    case "relation":
      return "many" in field ? readLinks(given, hasRecord) : readLink(field, isUnavailable(given) ? undefined : given);
    case "file":
      return (given ?? null) === null && "required" in field && field.required
        ? { fault: "a value" }
        : { value: null, isGiven: false };
    default:
      return readValue(field, given);
  }
}

/** A text that is given out once, such as a seat. ` A12` would look like `A12` to everybody, and be another one. */
function checkedSeat({ takes = [] }: Collection, read: Read, { type, owner, id }: Field): Read {
  const isGivenOut = type === "string" && takes.some(({ value: of }) => of?.owner === owner && of.id === id);
  if (!isGivenOut || !("value" in read) || typeof read.value !== "string") {
    return read;
  }
  const isClear = read.value === read.value.trim() && fold(read.value) !== "";
  return isClear ? read : { fault: "a text that is not empty and has no white space around it" };
}

function readLink(field: OfType<"relation">, given: unknown): Read {
  if ((given ?? null) === null) {
    return "required" in field && field.required ? { fault: "a value" } : { value: null, isGiven: given !== undefined };
  }
  const fault = faultOf({ type: "id" }, given);
  return fault === undefined ? { value: given, isGiven: true } : { fault };
}

function readLinks(given: unknown, hasRecord: boolean): Read {
  if (given === undefined) {
    return { value: [], isGiven: false };
  }
  const read = checkSeveral({ notEmpty: false }, Array.isArray(given) ? given : entriesOf(given), hasRecord);
  return "faults" in read ? { fault: read.faults[0] } : { value: read.value, isGiven: true };
}

/** What somebody got in place of a link that they may not see. It counts as not given (rule 57). */
function isUnavailable(given: unknown): boolean {
  const entries = entriesOf(given);
  return entries?.size === 1 && entries.get("unavailable") === true;
}

function readValue(field: ValueField, given: unknown): Read {
  const value = given ?? (given === undefined ? field.default : null) ?? null;
  if (value === null) {
    const fault = given === undefined ? "a value" : "a value that is not null";
    return field.required ? { fault } : { value, isGiven: given !== undefined };
  }
  const fault = faultOf(field, value);
  if (fault !== undefined) {
    return { fault };
  }
  if (value === "" && field.required) {
    return { fault: "a text that is not empty" };
  }
  const own = asSaved(field, value);
  const isDefault =
    field.default !== undefined && JSON.stringify(own) === JSON.stringify(asSaved(field, field.default));
  return { value: own, isGiven: given !== undefined && !isDefault };
}

function faultOf(shape: Parameters<typeof checkValue>[0], value: unknown): string | undefined {
  const checked = checkValue(shape, value);
  return checked.ok ? undefined : checked.faults.join("; ");
}

/**
 * A text is brought into the form NFC, a moment has its milliseconds and a decimal number all its places. So what is tested
 * is what will stand there, and the history has it as the column gives it back.
 */
export function asSaved(field: Field, value: unknown): unknown {
  switch (field.type) {
    case "string":
    case "text":
      return String(value).normalize("NFC");
    case "datetime":
      return momentOf(value);
    case "period": {
      const { start, end } = value as { start: string; end: string | null };
      return { start: momentOf(start), end: end === null ? null : momentOf(end) };
    }
    case "decimal":
      return withPlaces(String(value), field.scale);
    case "money": {
      const { amount, currency } = value as { amount: string; currency: string };
      return { amount: withPlaces(amount, 4), currency };
    }
    case "zonedDatetime":
      return { ...(value as object) };
    default:
      return value;
  }
}

function withPlaces(number: string, scale: number): string {
  const [whole = "", after = ""] = number.split(".");
  return scale === 0 ? whole : `${whole}.${after.padEnd(scale, "0")}`;
}

const momentOf = (value: unknown) => new Date(String(value)).toISOString();

function refuseLater(filled: readonly Filled[], given: ReadonlyMap<string, unknown>) {
  const later = filled.find(({ name: own, field }) => field.type === "file" && (given.get(own) ?? null) !== null);
  if (later !== undefined) {
    notYet(`a value in ${later.name}, because nothing tests yet what it points to`);
  }
}
