// Whether somebody may make, change or read a record (RFC 24 rules 5 to 7 and 9).
import { type Access, type Decision, decide, type Principal, type Rule } from "@unpublished/access";
import { holds, type Loaded, type Plain, type Way } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Collection } from "@unpublished/schema";
import { DataError, notYet } from "../error.ts";
import type { Filled } from "./content.ts";
import { askedOf, relatedIn, wholeOf } from "./loaded.ts";

export interface NewRecord {
  readonly collection: Collection;
  readonly id: string;
  /** What `data` itself writes, by the name of the system field. */
  readonly system: Readonly<Record<string, string | number | null>>;
  readonly filled: readonly Filled[];
}
type Rules = Pick<Access, "ruleOf">;

const denied = () => new DataError("access.denied", "You may not do this.");

export interface Creating {
  readonly rule: Rule;
  /**
   * The definition of an action from code or of a hook names what it writes, and `actions` lets nothing else get here. It
   * takes the place of the grant, and never of a restriction.
   */
  readonly declared: boolean;
}

/** Comes before anything else, so that whoever may never do it hears nothing of what they sent. */
export function rightBy(access: Rules, bearers: readonly Principal[], right: string, part: string): Creating {
  const rule = access.ruleOf(bearers, right);
  const declared = part !== right;
  if (rule.sides.length === 0 || (rule.never && !declared)) {
    throw denied();
  }
  return { rule, declared };
}

export function checkCreate({ rule, declared }: Creating, record: NewRecord, loaded: Loaded): void {
  const given = record.filled.filter(({ isGiven }) => isGiven).map(({ field }) => field);
  const decision = decide({
    ...{ rule, reading: "new record", record: loaded, after: "no change", fields: given, declared },
  });
  if (!decision.ok) {
    throw refusalOf(decision, record.filled);
  }
}

/**
 * Whether these fields may be changed. A right with a condition is refused as a fault of the framework, and never passed
 * over: the record after the change is not tested yet.
 */
export function checkChange({ rule, declared }: Creating, given: readonly Filled[]): void {
  if (hasCondition(rule, declared)) {
    notYet("a change of a record for which a right or a restriction has a condition");
  }
  if (declared) {
    return; // Only the restrictions would count, and there are none.
  }
  const fields = given.map(({ field }) => field);
  const decision = decide({ rule, reading: "new record", record: unasked, after: "no change", fields });
  if (!decision.ok) {
    throw refusalOf(decision, given);
  }
}

/** A declared right takes the place of the grants, so only the restrictions count. */
export const hasCondition = ({ sides, must }: Rule, declared = false): boolean =>
  must.length > 0 ||
  (!declared &&
    sides.some(({ parts }) => parts.some(({ before, after = before }) => !isAlways(before) || !isAlways(after))));
const isAlways = (plain: Plain) => "and" in plain && plain.and.length === 0;

const neverAsked = () => {
  throw new TypeError("A right without a condition asks nothing of the record.");
};
const unasked: Loaded = { value: neverAsked, has: neverAsked };

function refusalOf({ code, message, fields = [] }: Extract<Decision, { ok: false }>, filled: readonly Filled[]) {
  if (code !== "access.field_denied") {
    return code === "access.restricted" ? new DataError(code, message ?? "You may not do this.") : denied();
  }
  const names = filled.filter(({ field }) => fields.includes(field)).map(({ name }) => name);
  return new DataError(code, "You may not write this field.", names);
}

/**
 * The fields that each of them may read. Nothing if one of them may not read the record, or if only the database could
 * say so: the record is there by then, so whoever asks for it with `get` has the answer.
 */
export function readableOf(access: Rules, readers: readonly Principal[], record: NewRecord): Filled[] | undefined {
  const rule = access.ruleOf(readers, `${record.collection.name}.read`);
  if (!isInMemory(record, wholeOf(rule))) {
    return undefined;
  }
  const loaded = loadedNew(record, rule, new Map());
  const may = (fields: Filled["field"][]) =>
    decide({ rule, reading: "new record", record: loaded, after: "no change", fields }).ok;
  return may([]) ? record.filled.filter(({ field }) => may([field])) : undefined;
}

/** A relation of a new record that has a value. */
export interface Link {
  readonly name: string;
  readonly field: Ref;
  readonly target: Ref;
  readonly id: string;
}
/** By `askedOf`, what a rule asks about the records that the new one points to. */
export type Answers = Map<string, boolean>;

export const linksOf = ({ filled }: NewRecord): Link[] =>
  filled.flatMap(({ name, field, value }) =>
    field.type === "relation" && value !== null ? [{ name, field, target: field.target, id: String(value) }] : [],
  );

/** Only a record that has an ID of its own can point to itself. */
export const isItself = ({ collection, id }: NewRecord, { target, id: to }: Link): boolean =>
  to === id && target.owner === collection.owner && target.id === collection.id;

/** The relation of the new record that a question goes along, in either direction, if it has a value. */
export function linkFor(record: NewRecord, relation: Way): Link | undefined {
  if ("from" in relation && keyOf(relation.from.collection) !== keyOf(record.collection)) {
    return undefined;
  }
  const field = "to" in relation ? relation.to : relation.from.field;
  return linksOf(record).find((link) => keyOf(link.field) === keyOf(field));
}

/** Nothing else points to a new record yet, so of the questions from the other side only itself can answer yes. */
export function loadedNew(record: NewRecord, { params }: Pick<Rule, "params">, answers: Answers): Loaded {
  const { system, filled } = record;
  const values = new Map(filled.map(({ field, value }) => [keyOf(field), comparedOf(field.type, value)]));
  const loaded: Loaded = {
    has(relation, some) {
      const link = linkFor(record, relation);
      if (link === undefined || ("from" in relation && !isItself(record, link))) {
        return false;
      }
      const answer = isItself(record, link) ? holds(some, loaded, params) : answers.get(askedOf(relation, some));
      if (answer === undefined) {
        throw new TypeError("A rule asks about a related record that was not loaded.");
      }
      return answer;
    },
    value(part) {
      const value = "system" in part ? system[part.system] : "owner" in part ? values.get(keyOf(part)) : undefined;
      if (value === undefined) {
        throw new TypeError("A rule asks for a field that a new record does not have.");
      }
      return value;
    },
  };
  return loaded;
}

/** Whether the record itself is enough to answer, without a statement. */
function isInMemory(record: NewRecord, plain: Plain): boolean {
  return relatedIn(plain).every(({ relation, some }) => {
    const link = linkFor(record, relation);
    return link === undefined || (isItself(record, link) ? isInMemory(record, some) : "from" in relation);
  });
}
const keyOf = ({ owner, id }: Ref) => `${owner}.${id}`;

type Compared = NonNullable<ReturnType<Loaded["value"]>> | null;

/** A period and a time with a zone are only asked whether they are empty. */
function comparedOf(type: Filled["field"]["type"], value: unknown): Compared {
  return (type === "period" || type === "zonedDatetime") && value !== null
    ? JSON.stringify(value)
    : (value as Compared);
}
