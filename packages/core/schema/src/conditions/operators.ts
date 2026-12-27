// What a condition can name in a collection: its fields with their comparisons, and its relations (RFC 21 rules 2 to 7,
// 32, 33 and 36).
import {
  checkedParams,
  type Item,
  type Kind,
  type Operator,
  type Params,
  type Part,
  type Way,
} from "@unpublished/conditions";
import { amountFor, type Form, type Ref } from "@unpublished/contracts";
import type { Collection, CoreCollection, Field, FieldRef, Model, State, SystemField } from "../model.ts";
import { listOf, shownValue } from "../shown.ts";
import { checkValue, momentIn, type ValueShape } from "../values/values.ts";
import { longestList } from "./limits.ts";

export type AnyCollection = Collection | CoreCollection;

/** The type of a value, as a param has it too. A relation has the type "id", and `fee.currency` the type "currency". */
export type ComparedType = Exclude<Field["type"], "file" | "relation"> | "id" | "currency";

export interface Compared {
  /** As a condition from outside writes it (rule 2). */
  readonly name: string;
  /** What the name stands for, in case that another one is written the same. */
  readonly meaning: string;
  readonly part: Part;
  readonly type: ComparedType;
  /** Of a relation field: where it leads. */
  readonly target?: Ref;
  readonly shape: ValueShape | { readonly states: readonly State[] };
}

const equal: readonly Operator[] = ["isEmpty", "eq", "in"];
const order: readonly Operator[] = ["lt", "lte", "gt", "gte"];
const inside: readonly Operator[] = ["contains", "startsWith"];
/** Only in a filter: a right does not depend on what counts as the same letter (RFC 28 rules 18 and 19). */
const folded: readonly Operator[] = ["ieq", "icontains", "istartsWith"];

/** Of a type with several columns, the form is that of the one that is compared. */
const types: Readonly<Record<ComparedType, readonly [form: Form, operators: readonly Operator[]]>> = {
  id: ["id", equal],
  string: ["text", [...equal, ...order, ...inside, ...folded]],
  text: ["text", ["isEmpty", ...inside]],
  integer: ["integer", [...equal, ...order]],
  number: ["integer", [...equal, ...order]],
  bigint: ["bigint", [...equal, ...order]],
  decimal: ["decimal", [...equal, ...order]],
  float: ["float", ["isEmpty", ...order]],
  boolean: ["boolean", ["isEmpty", "eq"]],
  date: ["date", [...equal, ...order]],
  time: ["time", [...equal, ...order]],
  datetime: ["datetime", [...equal, ...order]],
  enum: ["text", equal],
  state: ["text", equal],
  money: ["decimal", ["isEmpty", ...order]],
  currency: ["text", ["eq", "in"]],
  period: ["datetime", ["isEmpty"]],
  // By its moment. No "eq": 8 in Berlin and 7 in London are one moment and two appointments.
  zonedDatetime: ["datetime", ["isEmpty", ...order]],
};
export const formOf = ({ type }: Compared): Form => types[type][0];
export const operatorsOf = ({ type }: Compared, kind: Kind = "filter"): readonly Operator[] =>
  types[type][1].filter((op) => kind === "filter" || !(folded.includes(op) || isOnlyInFilter(type, op)));
/**
 * A rule for access is also worked out in memory, from the time and the zone. If the rules of a zone have changed since the
 * field was saved, that would be another moment than the one in the database, and the same right would have two answers.
 */
const isOnlyInFilter = (type: ComparedType, op: Operator) => type === "zonedDatetime" && order.includes(op);

const systemFields: Readonly<Record<SystemField, "id" | "integer" | "datetime">> = {
  id: "id",
  version: "integer",
  createdAt: "datetime",
  createdBy: "id",
  updatedAt: "datetime",
  updatedBy: "id",
};

/** Also of one that a plugin added: merging has put the plugin's key in front (RFC 49 rules 8 and 9). */
export const nameIn = (_collection: AnyCollection, { name }: Field): string => name;

/** Without files and relations to several records, for which there are no rules yet. */
export function comparedIn(collection: AnyCollection): Compared[] {
  return [
    ...collection.fields.flatMap((field) => {
      const name = nameIn(collection, field);
      const plugin = field.owner === collection.owner ? "" : ` of the plugin ${shownValue(field.owner)}`;
      return comparedOf(name, `the field ${shownValue(field.name)}${plugin}`, field);
    }),
    ...(Object.keys(systemFields) as SystemField[]).map((system) => {
      const type = systemFields[system];
      return { name: system, meaning: `the system field "${system}"`, part: { system }, type, shape: { type } };
    }),
  ];
}

function comparedOf(name: string, meaning: string, field: Field): Compared[] {
  const part = { owner: field.owner, id: field.id };
  switch (field.type) {
    case "file":
      return [];
    case "relation":
      return "many" in field ? [] : [{ name, meaning, part, type: "id", target: field.target, shape: { type: "id" } }];
    case "number":
      return [{ name, meaning, part, type: "number", shape: { type: "integer" } }];
    case "state":
      return [{ name, meaning, part, type: "state", shape: { states: field.states } }];
    case "money": {
      const shape = { type: "money" } as const;
      const currency = { name: `${name}.currency`, meaning: `the currency of ${meaning}`, part: { currencyOf: part } };
      return [
        { name, meaning, part, type: "money", shape },
        { ...currency, type: "currency", shape },
      ];
    }
    default:
      return [{ name, meaning, part, type: field.type, shape: field }];
  }
}

/** How a state is written, and whether a fault may name what there is (rules 9 and 10). */
export interface Reader {
  readonly isStored: boolean;
  readonly givesNames: boolean;
}

/** One value, never a param. A fault says what is expected and never shows the value. */
export function readItem(
  { type, shape }: Compared,
  given: unknown,
  { isStored, givesNames }: Reader,
): { readonly item: Item } | { readonly expected: string } {
  if ("states" in shape) {
    const state = shape.states.find(({ id, name }) => (isStored ? id : name) === given);
    const names = shape.states.map(({ name }) => name);
    return state === undefined
      ? expected(given, givesNames ? `one of these: ${listOf(names)}` : "a state of this field")
      : { item: state.id };
  }
  if (type === "currency") {
    const isCurrency = checkValue(shape, { amount: "0", currency: given }).ok;
    return isCurrency ? { item: given as string } : { expected: "Expected: three letters from A to Z." };
  }
  if (type === "zonedDatetime") {
    return momentFrom(given);
  }
  // Only code can give an amount that it has calculated. With too many decimal places, each rounding would find other records.
  const outcome = checkValue(shape, amountFor(shape, given));
  if (!outcome.ok) {
    const { options } = shape;
    return expected(given, givesNames && options ? `one of these: ${listOf(options)}` : outcome.faults.join(", "));
  }
  return { item: itemOf(outcome.value) };
}

/** A moment as text, or a time and a zone, which become the moment that saving them gives. */
function momentFrom(given: unknown): { readonly item: Item } | { readonly expected: string } {
  const outcome = checkValue({ type: "zonedDatetime" }, given);
  const { local, zone } = (outcome.ok ? outcome.value : {}) as { readonly local?: string; readonly zone?: string };
  const moment = local === undefined || zone === undefined ? given : momentIn(local, zone);
  return checkValue({ type: "datetime" }, moment).ok
    ? { item: String(moment) }
    : expected(given, 'a time in UTC, such as "2027-03-01T07:00:00Z", or { "local", "zone" }');
}

/** Every type that has a comparison with a value is a text, a number, a boolean or an amount, which is a copy here. */
const itemOf = (value: unknown) => (typeof value === "string" ? value.normalize("NFC") : (value as Item));

const expected = (given: unknown, what: string) => ({
  expected: `Expected: ${what}.${given === null ? ' A field without a value is found with "isEmpty".' : ""}`,
});

/** What `{ param }` can stand for: the type of its value, or of each value of its list. */
export type KnownParams = Readonly<Record<string, { readonly type: Field["type"] | "id"; readonly list: boolean }>>;

const mostDigits = 38;

/** A param has no limits of its own, so the largest that a field may have count (RFC 13). */
const largest: Readonly<Partial<Record<Field["type"] | "id", ValueShape>>> = {
  string: { type: "string", max: 512 },
  text: { type: "text" },
  integer: { type: "integer" },
  number: { type: "integer" },
  bigint: { type: "bigint" },
  // As many on each side of the point. Together they are counted below.
  decimal: { type: "decimal", precision: 2 * mostDigits, scale: mostDigits },
  float: { type: "float" },
  boolean: { type: "boolean" },
  date: { type: "date" },
  time: { type: "time" },
  datetime: { type: "datetime" },
  money: { type: "money" },
  id: { type: "id" },
  relation: { type: "id" },
};

/** The values for the params of a condition. One without the form of its type counts as no value (rule 20). */
export function paramsOf(
  known: KnownParams | undefined,
  kind: Kind,
  values: Readonly<Record<string, unknown>>,
): { readonly params: Params; readonly refused: readonly string[] } {
  const refused: string[] = [];
  const good: [name: string, value: Item | readonly Item[]][] = [];
  for (const [name, given] of Object.entries(values)) {
    const param = known !== undefined && Object.hasOwn(known, name) ? known[name] : undefined;
    const shape = param && largest[param.type];
    const value = shape && (param.list ? paramList(shape, given, longestList[kind]) : paramItem(shape, given));
    if (value !== undefined) {
      good.push([name, value]);
    } else if (given !== undefined) {
      refused.push(name);
    }
  }
  return { params: { [checkedParams]: Object.fromEntries(good) }, refused };
}

function paramList(shape: ValueShape, given: unknown, longest: number): readonly Item[] | undefined {
  if (!Array.isArray(given) || given.length > longest) {
    return undefined;
  }
  const items = Array.from(given, (item: unknown) => paramItem(shape, item));
  return items.every((item) => item !== undefined) ? items : undefined;
}

function paramItem(shape: ValueShape, given: unknown): Item | undefined {
  const outcome = checkValue(shape, given);
  if (!outcome.ok) {
    return undefined;
  }
  const item = itemOf(outcome.value);
  // A lone 0 before the point counts as no digit, as in a field.
  const digits = shape.type === "decimal" ? String(item).replace(/^-?0?|\D/g, "").length : 0;
  return digits > mostDigits ? undefined : item;
}

export function collectionIn(model: Model, { owner, id }: Ref): AnyCollection {
  const found = [...model.collections, ...model.core].find((one) => one.owner === owner && one.id === id);
  if (found === undefined) {
    throw new TypeError(`The model has no collection with the owner ${owner} and the ID ${id}.`);
  }
  return found;
}

export interface Relation {
  /** As a condition from outside writes it (rule 3). */
  readonly name: string;
  /** From the other side: the collection and its field. Only there if the name is a shorter one. */
  readonly longName?: string;
  readonly part: Way;
  readonly collection: Ref;
  /** It leads to one record at most. */
  readonly isSingle: boolean;
}

/**
 * The records that point here have the plural of their collection, or the name that the relation gives them. What a plugin
 * points to and does not own keeps the long name, so that no new plugin takes a name that the app uses already. So does a member.
 */
export function wayBackTo(
  target: Pick<AnyCollection, "owner">,
  { from, holder, field }: { readonly from: FieldRef; readonly holder: AnyCollection; readonly field: Field },
): Pick<Relation, "name" | "longName" | "part" | "collection"> {
  const longName = `${holder.name}.${nameIn(holder, field)}`;
  const part = { from: { collection: from.collection, field: from.field } };
  return keepsLongName(field.owner, target.owner)
    ? { name: longName, part, collection: from.collection }
    : { name: from.inverse ?? holder.plural, longName, part, collection: from.collection };
}
/** `owner` has the relation, and `target` the collection that it leads to. */
export const keepsLongName = (owner: string, target: string): boolean =>
  target === "core" || (owner !== "app" && owner !== target);

/** What to say to whoever wrote the long name of a relation that has a short one. */
export function shortNameFor(relations: readonly Relation[], given: unknown): string | undefined {
  const name = relations.find(({ longName }) => longName !== undefined && longName === given)?.name;
  return name === undefined
    ? undefined
    : `Expected: ${shownValue(name)}, which is the name of this relation from here.`;
}

/** Its own relation fields, then those of others that lead here. One to several records has no rules yet. */
export function relationsOf(model: Model, collection: AnyCollection): Relation[] {
  return [
    ...collection.fields.flatMap((field) => {
      const { owner, id } = field;
      return field.type === "relation" && !("many" in field)
        ? [{ name: nameIn(collection, field), part: { to: { owner, id } }, collection: field.target, isSingle: true }]
        : [];
    }),
    ...collection.pointedAtBy.flatMap((from) => {
      const other = collectionIn(model, from.collection);
      const field = other.fields.find(({ owner, id }) => owner === from.field.owner && id === from.field.id);
      return field === undefined || ("many" in field && field.type === "relation")
        ? []
        : [{ ...wayBackTo(collection, { from, holder: other, field }), isSingle: false }];
    }),
  ];
}
