// The short form of code, `{ status: "open", dueOn: lt(today()) }`, as the filter of a question.
import { Comparison, type ComparisonPart, Moment, plainAmount } from "@unpublished/contracts";
import { comparedIn, entriesOf, type Model } from "@unpublished/schema";

type Type = ReturnType<typeof comparedIn>[number]["type"];
type Kind = "boolean" | "number" | "object" | "string";
/** Every other type is written as a text. */
const kinds: Readonly<Partial<Record<Type, Kind>>> = {
  boolean: "boolean",
  ...{ integer: "number", number: "number", float: "number" },
  money: "object",
};
const words: Readonly<Record<Kind, string>> = {
  boolean: "true or false",
  number: "a number",
  object: "an amount with a currency, in a comparison such as lt",
  string: "a text",
};

/**
 * Throws a `TypeError` for what cannot be meant: no field at all, `undefined`, `null`, or a value of another kind than the
 * field has. That is also each object or list that no function for comparing made, because it may have come in as JSON.
 */
export function whereOf({ collections, core }: Model, from: string, values: unknown): object {
  // `entriesOf` leaves out what is undefined, and a filter that was forgotten must not be left out.
  const given = entriesOf(values) === undefined ? [] : Object.entries(values as object);
  if (given.length === 0) {
    throw new TypeError("Expected: an object with a value for at least one field.");
  }
  const fields = [...collections, ...core].filter(({ name }) => name === from).flatMap(comparedIn);
  const types = new Map(fields.map(({ name, type }) => [name, type]));
  return { and: given.flatMap(([field, value]) => conditionsOf(field, value, types.get(field))) };
}

/**
 * The `where` of a question in code, always in the long form. Whoever makes the mark of a page writes the question as JSON,
 * where each comparison is an empty object. So nothing may see the short form.
 */
export function longWhereOf(model: Model, from: string, where: unknown): unknown {
  const given = entriesOf(where);
  // What is no object, and an empty one, is refused by whoever reads the long form.
  return given === undefined || given.size === 0 || isLong(given) ? where : whereOf(model, from, where);
}

/** A value of the short form is never a plain object or a list, so a field that is called like one of these words is no problem. */
function isLong(given: ReadonlyMap<string, unknown>): boolean {
  const holds = (name: string) => isPlain(given.get(name));
  return (
    ["and", "or", "not"].some(holds) ||
    (given.has("field") && given.has("op")) ||
    (given.has("relation") && ["some", "every", "none"].some(holds))
  );
}
const isPlain = (value: unknown) => Array.isArray(value) || entriesOf(value) !== undefined;

function conditionsOf(field: string, value: unknown, type: Type | undefined): object[] {
  if (value === undefined) {
    throw new TypeError(`${field} is undefined. Leave it out, or give it a value.`);
  }
  if (value === null) {
    throw new TypeError(`${field}: null is no value to look for. For an empty field, use empty().`);
  }
  const parts = Comparison.partsOf(value);
  if (parts === undefined && !isCalculated(value) && typeof value === "object" && Moment.askedBy(value) === undefined) {
    throw new TypeError(`${field}: an object or a list is no value here. Use a function, such as lt or oneOf.`);
  }
  return parts === undefined
    ? [{ field, op: "eq", value: checked(field, value, type) }]
    : parts.map((part) => compared(field, part, type));
}

function compared(field: string, part: ComparisonPart, type: Type | undefined): object {
  if (part.op === "isNotEmpty") {
    return { not: { field, op: "isEmpty" } };
  }
  if (part.op === "isEmpty") {
    return { field, op: part.op };
  }
  const { op, value } = part;
  if (op !== "in") {
    return { field, op, value: checked(field, value, type) };
  }
  if (!Array.isArray(value)) {
    throw new TypeError(`${field}: oneOf needs a list.`);
  }
  return { field, op, value: Array.from(value, (one) => checked(field, one, type)) };
}

/** A `Decimal` or a `Money`, which nobody can send. The question makes its text of it. */
const isCalculated = (value: unknown) => plainAmount(value) !== value;

/** Its kind only. Whether it is one of the options, or a day that exists, is said with all other faults of the question. */
function checked(field: string, value: unknown, type: Type | undefined): unknown {
  if (isCalculated(value) && (type === "decimal" || type === "money")) {
    return value;
  }
  const time = Moment.askedBy(value);
  if (time !== undefined && (type === undefined || type === "date" || type === "datetime")) {
    return time;
  }
  const kind = (type && kinds[type]) ?? "string";
  const isKnown = type !== undefined || typeof value !== "object";
  if (time !== undefined || value === null || !isKnown || (type !== undefined && typeof value !== kind)) {
    throw new TypeError(`${field}: expected ${words[kind]}.`);
  }
  return value;
}
