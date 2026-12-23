// Whether somebody may make or read a new record (RFC 24 rules 5 to 7 and 9).
import { type Access, type Decision, decide, type Principal, type Rule } from "@unpublished/access";
import type { Loaded } from "@unpublished/conditions";
import type { Collection } from "@unpublished/schema";
import { DataError } from "../error.ts";
import type { Filled } from "./content.ts";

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

/** Comes before anything else, so that whoever may never create hears nothing of what they sent. */
export function creatingBy(access: Rules, bearers: readonly Principal[], collection: string, part: string): Creating {
  const right = `${collection}.create`;
  const rule = access.ruleOf(bearers, right);
  const declared = part !== right;
  if (rule.sides.length === 0 || (rule.never && !declared)) {
    throw denied();
  }
  return { rule, declared };
}

export function checkCreate({ rule, declared }: Creating, record: NewRecord): void {
  const given = record.filled.filter(({ isGiven }) => isGiven).map(({ field }) => field);
  const decision = decide({
    ...{ rule, reading: "new record", record: loadedOf(record), after: "no change", fields: given, declared },
  });
  if (!decision.ok) {
    throw refusalOf(decision, record);
  }
}

function refusalOf({ code, message, fields = [] }: Extract<Decision, { ok: false }>, { filled }: NewRecord): DataError {
  if (code !== "access.field_denied") {
    return code === "access.restricted" ? new DataError(code, message ?? "You may not do this.") : denied();
  }
  const names = filled.filter(({ field }) => fields.includes(field)).map(({ name }) => name);
  return new DataError(code, "You may not write this field.", names);
}

/** The fields that each of them may read. Nothing if one of them may not read the record. */
export function readableOf(access: Rules, readers: readonly Principal[], record: NewRecord): Filled[] | undefined {
  const rule = access.ruleOf(readers, `${record.collection.name}.read`);
  const loaded = loadedOf(record);
  const may = (fields: Filled["field"][]) =>
    decide({ rule, reading: "new record", record: loaded, after: "no change", fields }).ok;
  return may([]) ? record.filled.filter(({ field }) => may([field])) : undefined;
}

/** Nothing points to a new record yet, and it points to nothing, because no relation takes a value yet. */
function loadedOf({ system, filled }: NewRecord): Loaded {
  const values = new Map(
    filled.map(({ field, value }) => [`${field.owner}.${field.id}`, comparedOf(field.type, value)]),
  );
  return {
    has: () => false,
    value(part) {
      const value =
        "system" in part ? system[part.system] : "owner" in part ? values.get(`${part.owner}.${part.id}`) : undefined;
      if (value === undefined) {
        throw new TypeError("A rule asks for a field that a new record does not have.");
      }
      return value;
    },
  };
}

type Compared = NonNullable<ReturnType<Loaded["value"]>> | null;

/** A period and a time with a zone are only asked whether they are empty. */
function comparedOf(type: Filled["field"]["type"], value: unknown): Compared {
  return (type === "period" || type === "zonedDatetime") && value !== null
    ? JSON.stringify(value)
    : (value as Compared);
}
