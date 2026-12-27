// The short form of code, `{ status: "open", dueOn: lt(today()) }`, as the filter of a question.
import {
  type AskedMoment,
  Comparison,
  type ComparisonPart,
  Moment,
  plainAmount,
  RelatedCondition,
} from "@unpublished/contracts";
import {
  type AnyCollection,
  collectionIn,
  comparedIn,
  entriesOf,
  type Model,
  relationsOf,
  shortNameFor,
} from "@unpublished/schema";
import { MomentFromNow } from "./times.ts";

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
export function whereOf(model: Model, from: string, values: unknown): object {
  const collection = [...model.collections, ...model.core].find(({ name }) => name === from);
  return whereIn({ model, collection }, values);
}

interface Around {
  readonly model: Model;
  /** Nothing for a name that no collection has. The reader of the long form refuses it. */
  readonly collection: AnyCollection | undefined;
}

function whereIn(around: Around, values: unknown): object {
  // `entriesOf` leaves out what is undefined, and a filter that was forgotten must not be left out.
  const given = entriesOf(values) === undefined ? [] : Object.entries(values as object);
  if (given.length === 0) {
    throw new TypeError("Expected: an object with a value for at least one field.");
  }
  return { and: given.flatMap(([key, value]) => conditionsAt(around, key, value)) };
}

/** A key names a relation to several records, a field, or a field behind a relation, in this order. */
function conditionsAt(around: Around, key: string, value: unknown): object[] {
  const { model, collection } = around;
  const relations = collection === undefined ? [] : relationsOf(model, collection);
  const asked = RelatedCondition.askedBy(value);
  const back = relations.find(({ name, isSingle }) => name === key && !isSingle);
  // A field with several links also takes `includes`, and whether it is empty.
  if (back !== undefined && !(asked === undefined && "to" in back.part)) {
    if (asked === undefined) {
      throw new TypeError(`${key}: several records can point here. Use some({ … }) or none({ … }).`);
    }
    const inside = { model, collection: collectionIn(model, back.collection) };
    const [values] = asked.given;
    // Without a word about what it has, any record will do.
    const wanted = asked.given.length === 0 ? { and: [] } : whereIn(inside, values);
    return [{ relation: key, [asked.quantifier]: wanted }];
  }
  // `contact.customer` can be the customer of a contact, and also the long name of the contacts of a customer.
  const place = placeOf(around, key);
  const short = asked === undefined && place.type !== undefined ? undefined : shortNameFor(relations, key);
  if (short !== undefined) {
    throw new TypeError(`${key}: ${short}`);
  }
  if (asked !== undefined) {
    const own = relations.filter(({ isSingle }) => !isSingle).map(({ name }) => name);
    const there = own.length === 0 ? "No relation leads here from another collection" : `These do: ${own.join(", ")}`;
    throw new TypeError(`${key}: ${asked.quantifier} stands at a relation from the other side. ${there}.`);
  }
  return conditionsOf(key, value, place);
}

/** Where a value stands: a field, and the relations on the way to it. */
interface FieldPlace {
  readonly field: string;
  readonly type: Type | undefined;
  readonly several?: true;
  /** The names of the relations, each of the collection behind the one before it. */
  readonly way: readonly string[];
}

/** Deeper than any question may go, so that it is refused for its depth and not for its name. */
const deepest = 4;

function placeOf({ model, collection }: Around, key: string, way: readonly string[] = []): FieldPlace {
  const field = collection && comparedIn(collection).find(({ name }) => name === key);
  if (collection === undefined || field !== undefined || way.length === deepest) {
    return { field: key, type: field?.type, way, ...(field?.several && { several: true }) };
  }
  const relation = relationsOf(model, collection).find(({ name, isSingle }) => isSingle && key.startsWith(`${name}.`));
  return relation === undefined
    ? { field: key, type: undefined, way }
    : placeOf({ model, collection: collectionIn(model, relation.collection) }, key.slice(relation.name.length + 1), [
        ...way,
        relation.name,
      ]);
}

/**
 * The condition behind the relations. If there is no record on the way, it is false, so its `not` fits. If one is hidden, it is
 * unknown, and so is its `not`.
 */
const behind = (way: readonly string[], condition: object): object =>
  way.reduceRight((some, relation) => ({ relation, some }), condition);

/** Also if there is no record on the way. */
const isEmptyAt = ({ field, way }: FieldPlace): object => {
  const [relation, ...rest] = way;
  return relation === undefined
    ? { field, op: "isEmpty" }
    : {
        or: [
          { field: relation, op: "isEmpty" },
          { relation, some: isEmptyAt({ field, type: undefined, way: rest }) },
        ],
      };
};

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

/** Twice "not" says nothing, also about what is unknown, and a condition has only so many levels. */
const oppositeOf = (condition: object): object => ("not" in condition ? (condition.not as object) : { not: condition });

/** What a field with several links can be compared with. */
const fitsSeveral: ReadonlySet<string> = new Set(["includes", "isEmpty", "isNotEmpty", "not"]);

/** `key` is what the code wrote, for the message. */
function conditionsOf(key: string, value: unknown, place: FieldPlace): object[] {
  if (value === undefined) {
    throw new TypeError(`${key} is undefined. Leave it out, or give it a value.`);
  }
  if (value === null) {
    throw new TypeError(`${key}: null is no value to look for. For an empty field, use empty().`);
  }
  const parts = Comparison.partsOf(value);
  if (parts === undefined && !isCalculated(value) && typeof value === "object" && Moment.askedBy(value) === undefined) {
    throw new TypeError(`${key}: an object or a list is no value here. Use a function, such as lt or oneOf.`);
  }
  const { field, type, way } = place;
  if (place.several && !parts?.every(({ op }) => fitsSeveral.has(op))) {
    throw new TypeError(`${key}: several records can stand here. Use includes(id), some({ … }) or none({ … }).`);
  }
  if (parts === undefined) {
    return [behind(way, { field, op: "eq", value: checked(key, value, type) })];
  }
  return parts.map((part) => compared(key, part, place));
}

function compared(key: string, part: ComparisonPart, place: FieldPlace): object {
  const { field, type, way } = place;
  switch (part.op) {
    case "not": {
      const [first, ...others] = conditionsOf(key, part.value, place);
      return oppositeOf(first === undefined || others.length > 0 ? { and: [first, ...others] } : first);
    }
    case "isEmpty":
      return isEmptyAt(place);
    case "isNotEmpty":
      return oppositeOf(isEmptyAt(place));
    case "includes":
      if (!place.several) {
        throw new TypeError(`${key}: includes stands only at a field with several links.`);
      }
      return behind([...way, field], { field: "id", op: "eq", value: checked(key, part.value, type) });
    case "in":
      if (!Array.isArray(part.value)) {
        throw new TypeError(`${key}: oneOf needs a list.`);
      }
      return behind(way, { field, op: part.op, value: Array.from(part.value, (one) => checked(key, one, type)) });
    default:
      return behind(way, { field, op: part.op, value: checked(key, part.value, type) });
  }
}

/** In the long form. A day beside a field with a time is its beginning, and a moment beside a field with a day is its day. */
function timeAs(type: Type | undefined, asked: AskedMoment): object {
  switch (asked.kind) {
    case "today":
      return type === "datetime" || type === "zonedDatetime"
        ? { startOf: "day", add: asked.days }
        : { today: asked.days };
    case "now":
      // From outside, nobody can ask for a moment beside this one.
      return asked.seconds === 0 ? (type === "date" ? { today: 0 } : { now: true }) : new MomentFromNow(asked.seconds);
    default:
      return { startOf: asked.span };
  }
}

/** A `Decimal` or a `Money`, which nobody can send. The question makes its text of it. */
const isCalculated = (value: unknown) => plainAmount(value) !== value;

/** Its kind only. Whether it is one of the options, or a day that exists, is said with all other faults of the question. */
function checked(field: string, value: unknown, type: Type | undefined): unknown {
  if (isCalculated(value) && (type === "decimal" || type === "money")) {
    return value;
  }
  const time = Moment.askedBy(value);
  if (
    time !== undefined &&
    (type === undefined || type === "date" || type === "datetime" || type === "zonedDatetime")
  ) {
    return timeAs(type, time);
  }
  if (type === "zonedDatetime" && typeof value === "object" && value !== null) {
    // Nothing but these two: it may have come in as JSON, and must not ask for a time that is worked out.
    const { local, zone } = value as { readonly local?: unknown; readonly zone?: unknown };
    return { local, zone };
  }
  const kind = (type && kinds[type]) ?? "string";
  const isKnown = type !== undefined || typeof value !== "object";
  if (time !== undefined || value === null || !isKnown || (type !== undefined && typeof value !== kind)) {
    throw new TypeError(`${field}: expected ${words[kind]}.`);
  }
  return value;
}
