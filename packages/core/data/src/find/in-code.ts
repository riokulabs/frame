// `find`, `findOne` and `exists` of `ctx.data`, with the rights of the code (RFC 27 rules 46 to 50).
import type { Principal } from "@unpublished/access";
import {
  Everything,
  type FoundRecord,
  type Page,
  type ReadCollection,
  type RecordValues,
  type Unavailable,
} from "@unpublished/contracts";
import type { Session } from "@unpublished/database";
import { entriesOf, placeIn } from "@unpublished/schema";
import { DataError, notYet } from "../error.ts";
import { type Place, prepare } from "./make-finder.ts";
import type { ReadQuestion } from "./read-question.ts";
import { whereOf } from "./where-of-values.ts";

export interface InCode extends Place {
  /** The name of the collection. */
  readonly from: string;
  readonly bearers: readonly Principal[];
  readonly now: string;
  /** Runs one question in the transaction of the code, or in one of its own. */
  readonly inSession: <T>(work: (session: Session) => Promise<T>) => Promise<T>;
}
type Finding = Pick<ReadCollection, "find" | "findOne" | "exists" | "count">;

export function findingIn({ from, bearers, now, inSession, ...place }: InCode): Finding {
  // A workspace has no setting for its zone yet.
  const prepared = (question: object, certain: boolean) =>
    prepare(place, { ...question, from }, { bearers, now, zone: "UTC", certain });
  const ask = async (question: object, certain: boolean) => {
    const { asked, list } = prepared(question, certain);
    if (asked.after !== undefined) {
      notYet('"after" in a question of code');
    }
    const { last: _, ...page } = await inSession(list);
    return { ...page, records: page.records.map((record) => forCode(record, asked.include)) };
  };
  const first = async (values: RecordValues, certain: boolean, more: object = {}) => {
    const { records } = await ask(
      { where: whereOf(place.model, from, values), sort: ["id"], limit: 1, ...more },
      certain,
    );
    return records[0];
  };
  return {
    async find(question, options) {
      if (entriesOf(question) === undefined) {
        throw new TypeError("Expected: an object with what to find. An empty one finds everything.");
      }
      noneUndefined(question);
      if (Object.hasOwn(question, "from")) {
        throw new TypeError(`from: leave it out. ctx.data has named the collection already, which is ${from}.`);
      }
      return ask(question, isCertain(options));
    },
    findOne: async (values, options) => first(values, isCertain(options)),
    exists: async (values) => (await first(values, true, { select: [] })) !== undefined,
    async count(...which) {
      const [values, options] = which;
      // Only without an argument, or with one that says so: a filter that was forgotten must not count everything.
      const isEverything = which.length === 0 || Everything.is(values);
      const question = isEverything ? {} : { where: whereOf(place.model, from, values) };
      return inSession(prepared(question, isCertain(options)).count);
    },
  };
}

/** A wrong word here would give "none" for something that is only hidden. */
function isCertain(options: unknown): boolean {
  if (options === undefined) {
    return false;
  }
  const given = entriesOf(options);
  const certain = given?.get("certain");
  const isKnown = given !== undefined && [...given.keys()].every((key) => key === "certain");
  if (!isKnown || (certain !== undefined && typeof certain !== "boolean")) {
    throw new TypeError('Expected as the second argument: { "certain": true }, or nothing.');
  }
  noneUndefined(options);
  return certain === true;
}

/**
 * `where: undefined` would find everything, so a key that is there needs a value. Each object is looked into once, and
 * without a call for each level, so no form and no depth can hurt. What is no plain object is refused by its reader.
 */
function noneUndefined(given: unknown): void {
  const seen = new Set<unknown>();
  const open: { readonly value: unknown; readonly place: string }[] = [{ value: given, place: "" }];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const { value, place } = next;
    const isList = Array.isArray(value);
    if (seen.has(value) || !(isList || entriesOf(value) !== undefined)) {
      continue;
    }
    seen.add(value);
    for (const [key, inside] of Object.entries(value as object)) {
      const there = isList ? `${place}[${key}]` : placeIn(place, key);
      if (inside === undefined) {
        throw new TypeError(`${there} is undefined. Leave it out, or give it a value.`);
      }
      if (typeof inside === "object" && inside !== null) {
        open.push({ value: inside, place: there });
      }
    }
  }
}

/** One record, and those that its relations brought along: each hides its fields from code that reads them by name. */
function forCode(record: FoundRecord, include: ReadQuestion["include"]): FoundRecord {
  const own = { ...record };
  for (const { name, question } of include) {
    const value = record[name];
    const each = (one: FoundRecord) => forCode(one, question.include);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const brought = value as FoundRecord | Pick<Page, "records" | "more"> | Unavailable;
      // A list has no ID, and neither has one that is unavailable.
      if ("id" in brought) {
        Object.assign(own, { [name]: each(brought as FoundRecord) });
      } else if ("records" in brought) {
        Object.assign(own, { [name]: { ...brought, records: brought.records.map(each) } });
      }
    }
  }
  return withHidden(own, record.restricted ?? []);
}

export const hidden = (fields: readonly string[]) =>
  new DataError("access.field_denied", "Somebody for whom this runs may not read this field.", fields);

/** Code that reads one by its name would take a missing value for an empty one. A copy and `JSON.stringify` leave it out. */
export function withHidden<T extends object>(record: T, fields: readonly string[]): T {
  for (const field of fields) {
    Object.defineProperty(record, field, {
      enumerable: false,
      get() {
        throw hidden([field]);
      },
    });
  }
  return record;
}
