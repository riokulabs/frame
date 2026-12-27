// The plain form of a condition: only "and", "or" comparisons, and "some" and "none" of related records (RFC 21
// rules 20 to 25, 37 and 38). It has no "not".
import type { Form, Ref } from "@unpublished/contracts";
import type {
  Checked,
  CheckedCondition,
  ExactOperator,
  FoldedOperator,
  Item,
  Kind,
  Operator,
  Param,
  Part,
  Related,
  Way,
} from "./condition.ts";
import { fold } from "./fold/fold.ts";

/** `isOther`: there is an amount, and its currency is not that of the value. */
export type Opposite = "isOther" | "isPresent" | "ne" | "notIn" | "notContains" | "notStartsWith";

/** An empty field, or a param without a value, passes no comparison but `isEmpty`, also none of the opposites. */
export type Plain =
  | { readonly and: readonly Plain[] }
  | { readonly or: readonly Plain[] }
  | {
      readonly field: Part;
      readonly op: ExactOperator | Opposite;
      readonly form: Form;
      readonly value?: Item | readonly Item[] | Param;
      /** What a field with a value answers when the param is an empty text. Without it, that is a value like any other. */
      readonly whenEmpty?: boolean;
      /** The folded form of the field is compared (RFC 28 rule 18). The value is folded already. */
      readonly folded?: true;
    }
  /** The name of a param. */
  | { readonly isMissing: string }
  | (Related & { readonly some: Plain })
  | (Related & { readonly none: Plain });

const opposites: Readonly<Record<ExactOperator, ExactOperator | Opposite>> = {
  isEmpty: "isPresent",
  eq: "ne",
  in: "notIn",
  lt: "gte",
  lte: "gt",
  gt: "lte",
  gte: "lt",
  contains: "notContains",
  startsWith: "notStartsWith",
};
const exact: Readonly<Record<FoldedOperator, ExactOperator>> = {
  ieq: "eq",
  icontains: "contains",
  istartsWith: "startsWith",
};
const isFolded = (op: Operator): op is FoldedOperator => Object.hasOwn(exact, op);

interface Setting {
  readonly kind: Kind;
  /** Which records of a collection count (rule 16). */
  readonly shown: (collection: Ref) => Plain;
}
type CheckedComparison = Extract<CheckedCondition, { form: Form }>;
type CheckedRelation = Extract<CheckedCondition, { relation: Way }>;

/**
 * What to ask of a condition: whether it certainly fits, or only whether it could. The opposite of "it certainly fits"
 * is "its opposite could fit". Only behind `none` the second question comes up (rule 23).
 */
type Question = "certain" | "possible";

/** `shown` says which records of a collection count. Where all do, it gives an empty `and`. */
export function plainOf({ kind, condition }: Checked, shown: (collection: Ref) => Plain): Plain {
  if (typeof shown !== "function") {
    throw new TypeError("plainOf has to know which records count.");
  }
  const known = (collection: Ref) => {
    const plain = shown(collection);
    if (typeof plain !== "object" || plain === null) {
      throw new TypeError(`Nobody said which records of ${collection.owner}.${collection.id} count.`);
    }
    return plain;
  };
  return turned({ kind, shown: known }, condition, false, "certain");
}

/** The condition, or with `isNot` its opposite. */
function turned(setting: Setting, condition: CheckedCondition, isNot: boolean, question: Question): Plain {
  if ("not" in condition) {
    return turned(setting, condition.not, !isNot, question);
  }
  if ("and" in condition || "or" in condition) {
    const parts = "and" in condition ? condition.and : condition.or;
    const plain = parts.map((part) => turned(setting, part, isNot, question));
    return "and" in condition === isNot ? { or: plain } : { and: plain };
  }
  if ("relation" in condition) {
    return "to" in condition.relation && condition.several === undefined
      ? linked(setting, condition, condition.relation.to, isNot, question)
      : pointing(setting, condition, isNot, question);
  }
  if (condition.several) {
    return withoutLinks(setting, condition, isNot);
  }
  return setting.kind === "access"
    ? comparedForAccess(condition, isNot, question)
    : comparedForFilter(setting, condition, isNot, question);
}

/** Whether a field with several links has none that counts. That is never unknown. */
function withoutLinks(setting: Setting, { field, collection }: CheckedComparison, isNot: boolean): Plain {
  if (collection === undefined || !("id" in field)) {
    throw new TypeError("Nobody said where the links of this field lead.");
  }
  const links = { relation: { to: field }, collection, several: true } as const;
  const counted = setting.shown(collection);
  return isNot ? { ...links, some: counted } : { ...links, none: counted };
}

function comparisonOf({ collection: _, isAmount: __, op, ...comparison }: CheckedComparison, isNot: boolean) {
  if (!isFolded(op)) {
    return { ...comparison, op: isNot ? opposites[op] : op };
  }
  if (typeof comparison.value !== "string") {
    throw new TypeError(`The comparison ${op} needs a text.`);
  }
  const value = fold(comparison.value);
  return { ...comparison, op: isNot ? opposites[exact[op]] : exact[op], value, folded: true as const };
}
/** In another currency, an amount is unknown, so it could fit and its opposite too (rule 37). */
const inOther = ({ field, form, op, value, isAmount }: CheckedComparison): Plain[] =>
  isAmount && op !== "isEmpty" && value !== undefined ? [{ field, op: "isOther", form, value }] : [];
const emptiness = (field: Part, form: Form, op: "isEmpty" | "isPresent" = "isEmpty"): Plain => ({ field, op, form });

/** Nobody knows what stands in an empty field or in a param without a value, so it could be anything (rule 13). */
function comparedForAccess(condition: CheckedComparison, isNot: boolean, question: Question): Plain {
  const { op, value } = condition;
  if (isFolded(op)) {
    throw new TypeError(`A condition for access does not have the comparison ${op}.`);
  }
  const isParam = typeof value === "object" && "param" in value;
  // Every text contains an empty one. A person whose attribute is empty would see every record.
  const isPart = isParam && (op === "contains" || op === "startsWith");
  const plain = { ...comparisonOf(condition, isNot), ...(isPart ? { whenEmpty: question === "possible" } : {}) };
  if (question === "certain" || op === "isEmpty") {
    return plain;
  }
  const missing = isParam ? [{ isMissing: value.param }] : [];
  return { or: [plain, emptiness(condition.field, condition.form), ...missing, ...inOther(condition)] };
}

/** An empty field is different from every value. A link to a record that does not count is unknown (rule 17). */
function comparedForFilter(setting: Setting, condition: CheckedComparison, isNot: boolean, question: Question): Plain {
  const { field, op, form, collection } = condition;
  const plain = comparisonOf(condition, isNot);
  const isEmpty: Plain = { ...emptiness(field, form), ...(isFolded(op) ? { folded: true } : {}) };
  if (collection === undefined || "system" in field || "currencyOf" in field) {
    const others = [
      ...(isNot && op !== "isEmpty" ? [isEmpty] : []),
      ...(question === "possible" ? inOther(condition) : []),
    ];
    return others.length > 0 ? { or: [plain, ...others] } : plain;
  }
  const relation = { to: field };
  const all = setting.shown(collection);
  if (question === "possible") {
    const isUnknown: Plain = { and: [emptiness(field, form, "isPresent"), { relation, collection, none: all }] };
    return { or: [plain, isUnknown, ...(isNot && op !== "isEmpty" ? [isEmpty] : [])] };
  }
  if (op === "isEmpty" && !isNot) {
    return plain;
  }
  const known: Plain = { and: [plain, { relation, collection, some: all }] };
  return isNot && op !== "isEmpty" ? { or: [known, isEmpty] } : known;
}

/** `every` is "none for which it is not so", and `none` is the opposite of `some`. So all three are `some`, turned around. */
function asSome(condition: CheckedRelation, isNot: boolean) {
  if ("some" in condition) {
    return { inner: condition.some, isInnerNot: false, isNone: isNot };
  }
  return "every" in condition
    ? { inner: condition.every, isInnerNot: true, isNone: !isNot }
    : { inner: condition.none, isInnerNot: false, isNone: !isNot };
}

/** A relation field, such as `customer`. If its record does not count, everything asked about it is unknown (rule 16). */
function linked(setting: Setting, condition: CheckedRelation, field: Ref, isNot: boolean, question: Question): Plain {
  const { relation, collection } = condition;
  const { inner, isInnerNot, isNone } = asSome(condition, isNot);
  const shown = setting.shown(collection);
  const isFilter = setting.kind === "filter";
  if (question === "certain") {
    const some: Plain = {
      ...{ relation, collection },
      some: { and: [shown, turned(setting, inner, isInnerNot !== isNone, "certain")] },
    };
    return isNone && isFilter ? { or: [some, emptiness(field, "id")] } : some;
  }
  // It could fit unless the opposite is certain.
  const none: Plain = {
    ...{ relation, collection },
    none: { and: [shown, turned(setting, inner, isInnerNot === isNone, "certain")] },
  };
  return !isNone && isFilter ? { and: [none, emptiness(field, "id", "isPresent")] } : none;
}

/**
 * All records that point here, such as `task.ticket`, or to which a field with several links points. Those that do not count
 * are not there.
 */
function pointing(setting: Setting, condition: CheckedRelation, isNot: boolean, question: Question): Plain {
  const { relation, collection, several } = condition;
  const way = { relation, collection, ...(several && { several }) };
  const { inner, isInnerNot, isNone } = asSome(condition, isNot);
  const shown = setting.shown(collection);
  // For none, no record may be left of which it could be true.
  const ofEach: Question = (question === "certain") === isNone ? "possible" : "certain";
  const part: Plain = { and: [shown, turned(setting, inner, isInnerNot, ofEach)] };
  const plain: Plain = isNone ? { ...way, none: part } : { ...way, some: part };
  // For access, nobody knows what holds of no record (rule 13).
  if (setting.kind === "filter" || isNone !== (question === "certain")) {
    return plain;
  }
  return isNone ? { and: [plain, { ...way, some: shown }] } : { or: [plain, { ...way, none: shown }] };
}

/** The field that has to be loaded: the currency is a part of the amount, and never a field of its own (rule 38). */
export const loadedPart = (part: Part): Exclude<Part, { currencyOf: Ref }> =>
  "currencyOf" in part ? part.currencyOf : part;

/** Tells the fields of one collection apart. No name of a system field has a dot. */
export function keyOf(part: Part): string {
  const field = loadedPart(part);
  return "system" in field ? field.system : `${field.owner}.${field.id}`;
}

/** The same for its relations. */
export const wayKeyOf = (way: Way): string =>
  "to" in way ? keyOf(way.to) : `${keyOf(way.from.collection)} ${keyOf(way.from.field)}`;

/** The fields and relations of the record itself that a plain form uses, each once. */
export function needsOf(plain: Plain): { readonly fields: readonly Part[]; readonly relations: readonly Way[] } {
  const fields = new Map<string, Part>();
  const relations = new Map<string, Way>();
  const collect = (part: Plain): void => {
    if ("field" in part) {
      fields.set(keyOf(part.field), loadedPart(part.field));
    } else if ("relation" in part) {
      relations.set(wayKeyOf(part.relation), part.relation);
    } else if (!("isMissing" in part)) {
      ("and" in part ? part.and : part.or).forEach(collect);
    }
  };
  collect(plain);
  return { fields: [...fields.values()], relations: [...relations.values()] };
}
