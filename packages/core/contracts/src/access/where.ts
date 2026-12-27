// Conditions of access rules, written as functions (RFC 22 rules 10 to 15). They give the objects of RFC 21 rule 1.
// Nothing is checked here. What cannot be meant becomes null, which every check refuses, and is never left out.
import type { Kinds } from "../action.ts";
import type { SystemField } from "../model.ts";

type Item = string | number | boolean;
/** An amount of money always names its currency. */
type Ordered = Item | Kinds["money"];
/** The ID of the member. */
export interface MemberValue {
  readonly param: "member";
}
export interface AttributeValue {
  readonly attribute: string;
}

export interface RuleCondition {
  and(...others: readonly RuleCondition[]): RuleCondition;
  or(...others: readonly RuleCondition[]): RuleCondition;
  not(): RuleCondition;
}

/** Only the model knows the fields of an app, and it checks them. A type would make each name possibly undefined. */
interface ByName {
  // biome-ignore lint/suspicious/noExplicitAny: see above.
  readonly [name: string]: any;
}
interface Words {
  eq(value: Item | MemberValue): RuleCondition;
  ne(value: Item | MemberValue): RuleCondition;
  in(values: readonly Item[] | AttributeValue): RuleCondition;
  notIn(values: readonly Item[] | AttributeValue): RuleCondition;
  lt(value: Ordered): RuleCondition;
  lte(value: Ordered): RuleCondition;
  gt(value: Ordered): RuleCondition;
  gte(value: Ordered): RuleCondition;
  contains(value: string): RuleCondition;
  startsWith(value: string): RuleCondition;
  isEmpty(): RuleCondition;
  isSet(): RuleCondition;
  /** Only for a relation. */
  isReadable(): RuleCondition;
}
/** Only for a field with several links. Each asks about the records behind it. */
interface SeveralWords {
  some(ask: Ask): RuleCondition;
  every(ask: Ask): RuleCondition;
  none(ask: Ask): RuleCondition;
}
/** A field, and the fields behind it if it is a relation. */
export type FieldWords = Words & SeveralWords & ByName;
export type RuleRecord = { readonly [N in SystemField]: Words } & ByName;
export type RulePrincipal = { readonly member: MemberValue } & ByName;
export type RuleFunction = (given: { readonly record: RuleRecord; readonly principal: RulePrincipal }) => RuleCondition;

type Ask = (record: RuleRecord) => RuleCondition;
/** The records that point to this one. */
export type Related = SeveralWords;

/** One call of a rule, with all that was made in it. */
interface Call {
  readonly made: Made[];
  readonly foreign: unknown[];
}
/** Stands for one record: that of the rule, or the related one that a function inside of it gets. */
interface About {
  readonly call: Call;
}
interface Made {
  readonly about: About;
  /** As RFC 21 writes it. */
  readonly written: object;
  uses: number;
}
interface Place {
  readonly about: About;
  /** The relations up to here, and the field. */
  readonly path: readonly (string | null)[];
}

// What stands behind each object that a rule gets. So nobody makes one by hand.
const conditions = new WeakMap<object, Made>();
const places = new WeakMap<object, Place>();
const values = new WeakSet<object>();

const behind = <T>(all: WeakMap<object, T>, value: unknown): T | undefined =>
  typeof value === "object" && value !== null ? all.get(value) : undefined;

const nothing = Object.freeze(Object.create(null));
/** Each name is one that somebody wrote, also `then` and `constructor`. Nothing comes from what objects have anyway. */
const byName = <T extends object>(get: (name: string) => unknown): T =>
  new Proxy(nothing, { get: (_, name) => (typeof name === "string" ? get(name) : undefined) });

function make(about: About, written: object): RuleCondition {
  const made: Made = { about, written: Object.freeze(written), uses: 0 };
  about.call.made.push(made);
  const join = (word: "and" | "or", others: readonly unknown[]) =>
    make(about, { [word]: Object.freeze([condition, ...others].map((one) => use(about, one))) });
  const condition: RuleCondition = Object.freeze({
    and: (...others: readonly RuleCondition[]) => join("and", others),
    or: (...others: readonly RuleCondition[]) => join("or", others),
    not: (...others: readonly unknown[]) => {
      about.call.foreign.push(...others);
      return make(about, { not: use(about, condition) });
    },
  });
  conditions.set(condition, made);
  return condition;
}

/** The condition as a part of another one about the same record. Anything else is noted, and null takes its place. */
function use(about: About, given: unknown): object | null {
  const made = behind(conditions, given);
  if (made?.about.call === about.call) {
    made.uses += 1;
  }
  if (made?.about === about) {
    return made.written;
  }
  about.call.foreign.push(made?.written ?? given);
  return null;
}

const steps = new WeakSet<object>();
/**
 * Whether this part of a condition comes from a path, such as `record.customer.region`, and not from a word such as `some`. A
 * path that could lead to several records would mean "one of them", and nobody has written that.
 */
export const isPathStep = (written: object): boolean => steps.has(written);

/** Puts `inner`, which is about the last record of the path, behind the relations that lead there. */
const reach = (relations: Place["path"], inner: object): object =>
  relations.reduceRight<object>((some, relation) => {
    const step = Object.freeze({ relation, some: Object.freeze(some) });
    steps.add(step);
    return step;
  }, inner);

const comparisons: Readonly<Record<Exclude<keyof Words, "isReadable">, readonly [op: string, isOpposite: boolean]>> = {
  eq: ["eq", false],
  ne: ["eq", true],
  in: ["in", false],
  notIn: ["in", true],
  lt: ["lt", false],
  lte: ["lte", false],
  gt: ["gt", false],
  gte: ["gte", false],
  contains: ["contains", false],
  startsWith: ["startsWith", false],
  isEmpty: ["isEmpty", false],
  isSet: ["isEmpty", true],
};

const nameOf = (name: unknown) => (typeof name === "string" ? name : null);
const itemOf = (value: unknown) =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : null;

/** A copy, read once. What is missing in it stays missing, for the check. With anything else in it, it is no amount. */
function amountOf(value: object): object | null {
  const keys = Reflect.ownKeys(value);
  return keys.length > 0 && keys.every((key) => key === "amount" || key === "currency")
    ? Object.freeze(Object.fromEntries(keys.map((key) => [key, itemOf(Reflect.get(value, key))])))
    : null;
}

function asValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return Object.freeze(Array.from(value, itemOf));
  }
  if (typeof value !== "object" || value === null) {
    return itemOf(value);
  }
  return values.has(value) ? value : amountOf(value);
}

/**
 * What a word was given. One value too many is kept, as a list. None where one is needed is null, and no empty list:
 * `notIn()` would then fit every record that has a value.
 */
function given(op: string, all: readonly unknown[]): { readonly value?: unknown } {
  if ((op === "isEmpty" || op === "isReadable") && all.length === 0) {
    return {};
  }
  return { value: all.length < 2 ? asValue(all[0]) : asValue(all) };
}

function wordOf({ about, path }: Place, word: string): ((...all: readonly unknown[]) => RuleCondition) | undefined {
  const relations = path.slice(0, -1);
  const name = path.at(-1);
  if (word === "isReadable") {
    return (...all) => make(about, reach(relations, { readable: name, ...given(word, all) }));
  }
  if (word === "some" || word === "every" || word === "none") {
    return (...all) => askEach({ about, path: relations }, name ?? null, word, all);
  }
  if (!Object.hasOwn(comparisons, word)) {
    return;
  }
  const [op, isOpposite] = comparisons[word as keyof typeof comparisons];
  return (...all) => {
    const comparison = Object.freeze({ field: name, op, ...given(op, all) });
    return make(about, reach(relations, isOpposite ? { not: comparison } : comparison));
  };
}

/** What a function says about each related record. One value too many, or something else than a function, is no condition. */
function askEach(
  { about, path }: Place,
  relation: string | null,
  word: keyof SeveralWords,
  all: readonly unknown[],
): RuleCondition {
  const [ask] = all;
  const inner: About = { call: about.call };
  const isAsked = all.length === 1 && typeof ask === "function";
  const given: unknown = isAsked ? ask(objectAt({ about: inner, path: [] })) : all;
  return make(about, reach(path, { relation, [word]: use(inner, given) }));
}

function objectAt(place: Place): FieldWords & RuleRecord {
  const next = (name: string) => objectAt({ ...place, path: [...place.path, name] });
  const object = byName<FieldWords & RuleRecord>((name) =>
    // The record itself has no words.
    place.path.length === 0 ? next(name) : (wordOf(place, name) ?? next(name)),
  );
  places.set(object, place);
  return object;
}

const newCall = (): Call => ({ made: [], foreign: [] });
/** Something else than a record gets a call of its own, so that its conditions belong to no rule. */
const placeOf = (record: unknown): Place => behind(places, record) ?? { about: { call: newCall() }, path: [] };

/** The field with this name. It is needed for a name with a hyphen, such as "my-key_skip", and for one that is called like a word. */
export function field(record: RuleRecord, name: string): FieldWords {
  const { about, path } = placeOf(record);
  return objectAt({ about, path: [...path, nameOf(name)] });
}

/** The records of another collection that point to this one with a relation, such as "task.ticket". */
export function related(record: RuleRecord, relation: string): Related {
  const place = placeOf(record);
  const asking = (word: keyof Related) => (ask: Ask) => askEach(place, nameOf(relation), word, [ask]);
  return { some: asking("some"), every: asking("every"), none: asking("none") };
}

/** What a function gave, and what rule 15 of RFC 22 has to know about it. Each condition as RFC 21 writes it. */
export interface RuleRead {
  /** Undefined if it gave no condition about its record that was made in this call. */
  readonly condition: object | undefined;
  /** Made, and in no other condition. */
  readonly unused: readonly object[];
  /** In more than one place. */
  readonly repeated: readonly object[];
  /** Given in place of a condition: one of another call or about another record, or anything else. */
  readonly foreign: readonly unknown[];
}

const valueFor = <T extends object>(value: T): T => {
  values.add(value);
  return Object.freeze(value);
};
const member = valueFor<MemberValue>({ param: "member" });

/** Calls the function once. An error of it comes out as it is. */
export function readRule(ask: RuleFunction): RuleRead {
  const about: About = { call: newCall() };
  const principal = byName<RulePrincipal>((name) => (name === "member" ? member : valueFor({ attribute: name })));
  const condition = use(about, ask({ record: objectAt({ about, path: [] }), principal })) ?? undefined;
  const { made, foreign } = about.call;
  const usedBy = (fits: (uses: number) => boolean) => made.filter(({ uses }) => fits(uses)).map((one) => one.written);
  return { condition, unused: usedBy((uses) => uses === 0), repeated: usedBy((uses) => uses > 1), foreign };
}
