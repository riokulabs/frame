// Whether somebody may make, change or read a record (RFC 24 rules 5 to 7 and 9).
import { type Access, type Decision, decide, type Principal, type Rule } from "@unpublished/access";
import { holds, type Loaded, type Plain, type Way } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Collection } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import type { Filled } from "./content.ts";
import { askedOf, relatedIn, wholeOf } from "./loaded.ts";

export interface NewRecord {
  readonly collection: Collection;
  readonly id: string;
  /** What `data` itself writes, by the name of the system field. */
  readonly system: Readonly<Record<string, string | number | null>>;
  readonly filled: readonly Filled[];
}
/** A new record, or one that is there, as it will be after a change that is not written yet. */
export interface NextRecord extends NewRecord {
  readonly wasThere?: true;
}
type Rules = Pick<Access, "ruleOf">;

const denied = () => new RaisedDataError("access.denied", "You may not do this.");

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

/** Whether what the record holds makes a difference. */
export const hasCondition = ({ sides, must }: Rule): boolean =>
  must.length > 0 ||
  sides.some(({ parts }) => parts.some(({ before, after = before }) => !isAlways(before) || !isAlways(after)));
const isAlways = (plain: Plain) => "and" in plain && plain.and.length === 0;

/** What a rule asks after a change, in the place of what it asks before one. */
export const afterRule = (rule: Rule): Rule => ({
  ...rule,
  sides: rule.sides.map(({ parts }) => ({
    parts: parts.map(({ before, after = before, fields }) => ({ before: after, fields })),
  })),
});

export function refusalOf({ code, message, fields = [] }: Extract<Decision, { ok: false }>, filled: readonly Filled[]) {
  if (code !== "access.field_denied") {
    return code === "access.restricted" ? new RaisedDataError(code, message ?? "You may not do this.") : denied();
  }
  const names = filled.filter(({ field }) => fields.includes(field)).map(({ name }) => name);
  return new RaisedDataError(code, "You may not write this field.", names);
}

/**
 * The fields that each of them may read. Nothing if one of them may not read the record, or if only the database could
 * say so: the record is there by then, so whoever asks for it with `get` has the answer.
 */
export function readableOf(access: Rules, readers: readonly Principal[], record: NextRecord): Filled[] | undefined {
  const restricted = restrictedOf(access, readers, record);
  return restricted === undefined || restricted === "not known"
    ? undefined
    : record.filled.filter(({ name }) => !restricted.has(name));
}

/**
 * The names of the fields that one of them may not read. Nothing if one of them may not read the record, and "not known" if
 * only the database can say so.
 */
export function restrictedOf(
  access: Rules,
  readers: readonly Principal[],
  record: NextRecord,
): ReadonlySet<string> | "not known" | undefined {
  const rule = access.ruleOf(readers, `${record.collection.name}.read`);
  if (rule.never) {
    return undefined;
  }
  const loaded = loadedIn(record, rule);
  if (loaded === undefined) {
    return "not known";
  }
  const may = (fields: Filled["field"][]) =>
    decide({ rule, reading: "new record", record: loaded, after: "no change", fields }).ok;
  return may([]) ? new Set(record.filled.flatMap(({ name, field }) => (may([field]) ? [] : [name]))) : undefined;
}

/** Whether they may read this field of each record that they may read at all. Then its name tells them nothing new. */
export function readsAlways(
  access: Rules,
  readers: readonly Principal[],
  { name }: Collection,
): (field: Ref) => boolean {
  const { never, sides } = access.ruleOf(readers, `${name}.read`);
  return ({ owner, id }) =>
    !never && sides.every(({ parts }) => parts.every(({ fields }) => fields.has(`${owner}.${id}`)));
}

/** What a rule asks about the record, if the record itself is enough to answer. */
export const loadedIn = (record: NextRecord, rule: Rule): Loaded | undefined =>
  isInMemory(record, wholeOf(rule)) ? loadedNext(record, rule, new Map()) : undefined;

/** A relation of the record that has a value. Of a field with several links, one that somebody named. */
export interface Link {
  readonly name: string;
  readonly field: Ref;
  readonly target: Ref;
  readonly id: string;
  readonly isGiven: boolean;
}
/** By `askedOf`, what a rule asks about the records that the new one points to. */
export type Answers = Map<string, Answer>;
export interface Answer {
  readonly fits: boolean;
  /** One of them is not there any more, as a record in the trash can have it. Nobody knows what would hold of that one. */
  readonly isOneGone?: boolean;
}

export const linksOf = ({ filled }: NewRecord): Link[] =>
  filled.flatMap(({ name, field, value, isGiven }) =>
    field.type === "relation" && !("many" in field) && value !== null
      ? [{ name, field, target: field.target, id: String(value), isGiven }]
      : [],
  );

/** Only a record that has an ID of its own can point to itself. */
export const isItself = ({ collection, id }: NewRecord, { target, id: to }: Link): boolean =>
  to === id && target.owner === collection.owner && target.id === collection.id;

/** Where the record points along the relation that a question goes, in either direction. */
export function linksAlong(record: NewRecord, relation: Way): Link[] {
  if ("from" in relation && keyOf(relation.from.collection) !== keyOf(record.collection)) {
    return [];
  }
  const asked = keyOf("to" in relation ? relation.to : relation.from.field);
  const one = record.filled.find(({ field }) => keyOf(field) === asked);
  if (one === undefined || one.field.type !== "relation") {
    return [];
  }
  const { name, field, value, named } = one;
  const ids = Array.isArray(value) ? value.map(String) : value === null ? [] : [String(value)];
  const given = named && new Set(named);
  return ids.map((id) => ({ name, field, target: field.target, id, isGiven: given ? given.has(id) : one.isGiven }));
}
export const isAnything = (plain: Plain): boolean => "and" in plain && plain.and.length === 0;

/** Nothing else points to a new record yet, so of the questions from the other side only itself can answer yes. */
export function loadedNext(record: NextRecord, { params }: Pick<Rule, "params">, answers: Answers): Loaded {
  const { system, filled } = record;
  const values = new Map(filled.map(({ field, value }) => [keyOf(field), comparedOf(field.type, value)]));
  const loaded: Loaded = {
    has(relation, some, isNone) {
      const links = linksAlong(record, relation);
      const others = links.filter((link) => !isItself(record, link));
      if (others.length < links.length && holds(some, loaded, params)) {
        return true;
      }
      if ("to" in relation ? others.length === 0 : record.wasThere !== true) {
        return false;
      }
      const answer = answers.get(askedOf(relation, some));
      if (answer === undefined) {
        throw new TypeError("A rule asks about a related record that was not loaded.");
      }
      return answer.fits || (isNone && answer.isOneGone === true);
    },
    value(part) {
      const value = "system" in part ? system[part.system] : "owner" in part ? values.get(keyOf(part)) : undefined;
      if (value === undefined) {
        throw new TypeError("A rule asks for a field that was not read.");
      }
      return value;
    },
  };
  return loaded;
}

/** Whether the record itself is enough to answer, without a statement. */
function isInMemory(record: NextRecord, plain: Plain): boolean {
  return relatedIn(plain).every(({ relation, some }) => {
    if ("from" in relation && record.wasThere === true) {
      return false; // Others can point to it by now.
    }
    return linksAlong(record, relation).every((link) =>
      isItself(record, link) ? isInMemory(record, some) : "from" in relation,
    );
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
