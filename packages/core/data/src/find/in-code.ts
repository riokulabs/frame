// What `ctx.data` finds, counts and adds up, with the rights of the code (RFC 27 rules 46 to 50).
import type { Asker, Principal } from "@unpublished/access";
import {
  checkList,
  checkPage,
  Everything,
  eachOf,
  type FoundRecord,
  type Json,
  type Page,
  type PageQuestion,
  type ReadCollection,
  type RecordValues,
  type Unavailable,
} from "@unpublished/contracts";
import { leavePage, type Session } from "@unpublished/database";
import { collectionIn, comparedIn, entriesOf, type Model, nameIn, placeIn } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import type { Guess } from "../who/who.ts";
import { isTooManyRecords } from "./answer-size.ts";
import { longIncludeOf } from "./include-in-code.ts";
import { most } from "./limits.ts";
import { loopOf } from "./loop.ts";
import { type Place, prepare } from "./make-finder.ts";
import { keysOfProcess, type LastRecord, type MarkKey, markedPage } from "./mark.ts";
import { orderMark } from "./order.ts";
import { type ReadQuestion, readQuestion } from "./read-question.ts";
import { linkNames } from "./several-links.ts";
import { longWhereOf, whereOf } from "./where-of-values.ts";

export interface InCode extends Place {
  /** The name of the collection. */
  readonly from: string;
  readonly bearers: readonly Principal[];
  /** Whoever the code works for. The mark of a page is for them alone. */
  readonly asker: Asker | undefined;
  readonly workspaceId: string;
  /** Those of the app, so that a mark is good on each server and after a new start. */
  readonly markKeys?: readonly MarkKey[] | undefined;
  readonly now: string;
  /** Hears of each record that the code gets, also of those that its relations bring along. */
  readonly saw?: ((id: string, version: number) => void) | undefined;
  /** `bearers` have his roles of last time. Only for a question that begins with a list, whose answer says whether it is right. */
  readonly guess?: Guess | undefined;
  /** Runs one question in the transaction of the code, or in one of its own. */
  readonly inSession: <T>(work: (session: Session) => Promise<T>) => Promise<T>;
}
type Finding = Omit<ReadCollection, "get" | "history">;
type OneOptions = NonNullable<Parameters<ReadCollection["get"]>[1]>;

export function findingIn({
  from,
  bearers,
  asker,
  workspaceId,
  markKeys = [],
  now,
  saw = () => {},
  guess,
  inSession,
  ...place
}: InCode): Finding {
  // A workspace has no setting for its zone yet.
  const prepared = (
    question: object,
    certain: boolean,
    more: { readonly sum?: string; readonly several?: "ids"; readonly loop?: object } = {},
  ) => prepare(place, { ...question, from }, { bearers, now, zone: "UTC", isComplete: true, certain, ...more });
  /** Only without an argument, or with one that says so: a filter that was forgotten must not mean everything. */
  const whereIn = (which: readonly unknown[]): object | undefined =>
    which.length === 0 || Everything.is(which[0]) ? undefined : whereOf(place.model, from, which[0]);
  const pageOf = async (question: object, certain: boolean, loop?: object) => {
    const { asked, list } = prepared(question, certain, { ...(loop && { loop }) });
    const about = {
      ...{ workspaceId, asker, order: orderMark(place.model, asked), after: asked.after },
      roles: bearers.flatMap((one) => (one.kind === "system" ? one.roles : [])),
      // As JSON, because a calculated amount in it is an object that has no properties.
      question: JSON.parse(JSON.stringify({ ...question, from })) as Readonly<Record<string, Json>>,
    };
    const keys = markKeys.length > 0 ? markKeys : await keysOfProcess();
    const page = await markedPage(keys, about, (mark) => inSession((session) => list(session, mark, undefined, guess)));
    return { ...page, records: page.records.map((record) => forCode(place.model, asked, record, saw)) };
  };
  const longInclude = (given: object) =>
    Object.hasOwn(given, "include") && {
      include: longIncludeOf(place.model, from, (given as { readonly include?: unknown }).include),
    };
  const first = async (values: RecordValues, { certain, strong }: Known, more: object = {}) => {
    const question = { where: whereOf(place.model, from, values), sort: ["id"], limit: 1, strong, ...more };
    const { asked, list } = prepared(question, certain, { several: "ids" });
    const found = await inSession((session) => list(session, undefined, undefined, guess));
    return { record: found.records[0], asked };
  };
  const ask = async (question: object, options: unknown, check: (question: object) => void): Promise<Page> => {
    if (entriesOf(question) === undefined) {
      throw new TypeError("Expected: an object with what to find. An empty one finds everything.");
    }
    check(question);
    noneUndefined(question);
    if (Object.hasOwn(question, "from")) {
      throw new TypeError(`from: leave it out. ctx.data has named the collection already, which is ${from}.`);
    }
    const where = Object.hasOwn(question, "where") && {
      where: longWhereOf(place.model, from, (question as { where?: unknown }).where),
    };
    const long = { ...question, ...where, ...longInclude(question) };
    const { certain } = knownIn(options);
    const loop = loopOf(question);
    if (loop === undefined) {
      return pageOf(long, certain);
    }
    leavePage(loop);
    return largestThatFits((limit) => pageOf({ ...long, limit }, certain, loop), (question as PageQuestion).limit);
  };
  const page: Finding["page"] = (question, options) => ask(question, options, checkPage);
  return {
    find: async (question, options) => (await ask(question, options, (given) => checkList(given, "find"))).records,
    page,
    each: eachOf(page),
    async findOne(values, options) {
      const known = knownIn(options, ["strong", "include"]);
      const { record, asked } = await first(values, known, { ...(options && longInclude(options)) });
      return record && forCode(place.model, asked, record, saw, true);
    },
    // It decides something, so it is always both. On a cluster it cannot be `strong` yet, and answers all the same.
    exists: async (values) =>
      (await first(values, { certain: true, strong: false }, { select: [] })).record !== undefined,
    async count(...which) {
      const where = whereIn(which);
      const { certain, strong } = knownIn(which[1], ["strong"]);
      return inSession(prepared({ ...(where && { where }), strong }, certain).count);
    },
    async sum(...given) {
      const [field, ...which] = given;
      if (typeof field !== "string") {
        throw new TypeError("Expected as the first argument: the name of the field to add up.");
      }
      const [values, options] = which;
      noOptionsIn(place.model, from, values);
      const { certain, strong } = knownIn(options, ["strong", "currency"]);
      const currency = options?.currency;
      const conditions = [
        whereIn(which),
        currency === undefined ? undefined : currencyIs(place.model, from, field, currency),
      ];
      const asked = conditions.filter((one) => one !== undefined);
      const sum = await inSession(
        prepared({ ...(asked.length > 0 && { where: { and: asked } }), strong }, certain, { sum: field }).sum,
      );
      return currency === undefined || typeof sum === "string" ? sum : (sum[0] ?? { amount: "0.0000", currency });
    },
  };
}

/** With `first` records, or with a quarter of them as often as they are too many for one answer with all that they bring along. */
async function largestThatFits(pageWith: (limit: number) => Promise<Page>, first = most.limit): Promise<Page> {
  for (let limit = first; ; limit = Math.ceil(limit / 4)) {
    try {
      return await pageWith(limit);
    } catch (error) {
      if (limit === 1 || !isTooManyRecords(error)) {
        throw error;
      }
    }
  }
}

/**
 * One record with what its relations bring along, by the rules of a list with this one record. Nothing if it is not there for
 * all of them. A key that is there with `undefined` throws.
 */
export async function oneWith(
  { from, bearers, now, saw = () => {}, guess, ...place }: Omit<InCode, "asker" | "workspaceId" | "inSession">,
  session: Session,
  id: string,
  asked: OneOptions,
): Promise<FoundRecord | undefined> {
  noneUndefined(asked);
  const { select } = asked;
  const question = {
    from,
    ...(select && { select }),
    include: longIncludeOf(place.model, from, asked.include),
    limit: 1,
  };
  const { asked: read, list } = prepare(place, question, {
    bearers,
    now,
    zone: "UTC",
    isComplete: true,
    several: "ids",
  });
  const [record] = (await list(session, undefined, [id], guess)).records;
  return record && forCode(place.model, read, record, saw, true);
}

/**
 * Reads the question at once, and refuses what `find` refuses. What it gives finds those among some records that fit, each
 * with what may be read of `select` and the names of the rest under `restricted`. Several links are never looked up for it.
 */
export function amongThese(
  { from, bearers, now, ...place }: Omit<InCode, "asker" | "workspaceId" | "markKeys" | "saw" | "inSession">,
  { where, select }: { readonly where?: unknown; readonly select: readonly string[] },
): (session: Session, ids: readonly string[]) => Promise<readonly FoundRecord[]> {
  noneUndefined({ where: where ?? {} });
  const question = {
    ...{ from, select, limit: most.limit },
    ...(where !== undefined && { where: longWhereOf(place.model, from, where) }),
  };
  const { list } = prepare(place, question, { bearers, now, zone: "UTC", several: "rights" });
  return async (session, ids) => (await list(session, undefined, ids)).records;
}

/** The IDs of all that `find` would give for this, or nothing if there are more than `mostIds`. */
export async function allThatFit(
  session: Session,
  { from, bearers, now, ...place }: Omit<InCode, "asker" | "workspaceId" | "markKeys" | "saw" | "inSession">,
  where: unknown,
  mostIds: number,
): Promise<readonly string[] | undefined> {
  const question = {
    ...{ from, select: [], sort: ["id"], limit: most.limit },
    ...(where !== undefined && { where: longWhereOf(place.model, from, where) }),
  };
  const { list } = prepare(place, question, { bearers, now, zone: "UTC", several: "rights" });
  const ids: string[] = [];
  for (let mark: LastRecord | undefined; ; ) {
    const { records, last }: Awaited<ReturnType<typeof list>> = await list(session, mark);
    ids.push(...records.map(({ id }) => id));
    if (ids.length > mostIds || (last !== undefined && ids.length === mostIds)) {
      return undefined;
    }
    if (last === undefined) {
      return ids;
    }
    mark = last;
  }
}

/** What a fixed filter asks, if that is the same at every moment. */
const askedAlways = new WeakMap<object, { text?: string }>();

/**
 * The filter in its long form, as it is now. It is asked again and again, and by then the code can have changed its own
 * object.
 */
export function fixedWhere(model: Model, from: string, where: unknown): unknown {
  noneUndefined({ where });
  const fixed = copyOf(longWhereOf(model, from, where));
  if (typeof fixed === "object" && fixed !== null) {
    askedAlways.set(fixed, {});
  }
  return fixed;
}
/** An amount or a time that was made by a function never changes. */
function copyOf(value: unknown): unknown {
  if (Array.isArray(value)) {
    return Array.from(value, copyOf);
  }
  const given = entriesOf(value);
  return given === undefined ? value : Object.fromEntries([...given].map(([key, one]) => [key, copyOf(one)]));
}

/**
 * What `where` asks at this moment, as a text: the same for two of them only if they ask the same. `today()` is a date in it.
 * Nothing for one that is refused.
 */
export function askedIn({ model, from, now }: Pick<InCode, "model" | "from" | "now">, where: unknown) {
  if (where === undefined) {
    return "";
  }
  const always = typeof where === "object" && where !== null ? askedAlways.get(where) : undefined;
  if (always?.text !== undefined) {
    return always.text;
  }
  let usesNow = false;
  const moment = {
    zone: "UTC",
    get now() {
      usesNow = true;
      return Date.parse(now);
    },
  };
  try {
    noneUndefined({ where });
    const read = readQuestion(model, { from, where: longWhereOf(model, from, where) }, moment);
    const text = read.ok ? JSON.stringify(read.question.where?.condition) : undefined;
    if (always !== undefined && !usesNow && text !== undefined) {
      always.text = text;
    }
    return text;
  } catch (error) {
    if (error instanceof TypeError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * `sum("fee", { currency: "EUR" })` lacks the filter in front of it. A collection can have a field with such a name: then
 * it is a filter.
 */
function noOptionsIn({ collections, core }: Model, from: string, values: unknown): void {
  const fields = [...collections, ...core].filter(({ name }) => name === from).flatMap(comparedIn);
  const option = ["certain", "strong", "currency"].find((name) => entriesOf(values)?.has(name));
  if (option !== undefined && !fields.some(({ name }) => name === option)) {
    throw new TypeError(
      `${option} is an option, and stands behind the filter. For every record, write all() before it.`,
    );
  }
}

/** As a condition, it is checked like any other currency. Throws for a field that has none. */
function currencyIs({ collections, core }: Model, from: string, name: string, currency: string): object {
  const collection = [...collections, ...core].find((one) => one.name === from);
  const field = collection?.fields.find((one) => nameIn(collection, one) === name);
  if (field?.type !== "money") {
    throw new TypeError(`${name}: only an amount of money has a currency.`);
  }
  return { field: `${name}.currency`, op: "eq", value: currency };
}

interface Known {
  readonly certain: boolean;
  readonly strong: boolean;
}

/** A wrong word here would give "none" for something that is only hidden, or an old answer. */
function knownIn(options: unknown, others: readonly string[] = []): Known {
  if (options === undefined) {
    return { certain: false, strong: false };
  }
  const given = entriesOf(options);
  const [certain, strong] = ["certain", "strong"].map((name) => given?.get(name));
  const isKnown = given !== undefined && [...given.keys()].every((key) => key === "certain" || others.includes(key));
  const isYesOrNo = [certain, strong].every((one) => one === undefined || typeof one === "boolean");
  if (!isKnown || !isYesOrNo) {
    const known = ['"certain": true', ...others.map((name) => `"${name}": ${name === "strong" ? "true" : "…"}`)].join(
      ", ",
    );
    throw new TypeError(`Expected as the last argument: { ${known} }, or nothing.`);
  }
  noneUndefined(options);
  return { certain: certain === true, strong: strong === true };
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
function forCode(
  model: Model,
  { collection, include }: Pick<ReadQuestion, "collection" | "include">,
  record: FoundRecord,
  saw: NonNullable<InCode["saw"]>,
  isOne = false,
): FoundRecord {
  saw(record.id, Number(record.version));
  const own = { ...record };
  for (const { name, question } of include) {
    const value = record[name];
    const each = (one: FoundRecord) => forCode(model, question, one, saw);
    if (Array.isArray(value)) {
      Object.assign(own, { [name]: (value as readonly unknown[] as readonly FoundRecord[]).map(each) });
    } else if (typeof value === "object" && value !== null) {
      const brought = value as FoundRecord | Pick<Page, "records" | "more"> | Unavailable;
      // A list has no ID, and neither has one that is unavailable.
      if ("id" in brought) {
        Object.assign(own, { [name]: each(brought as FoundRecord) });
      } else if ("records" in brought) {
        Object.assign(own, { [name]: { ...brought, records: brought.records.map(each) } });
      }
    }
  }
  const names = isOne ? [] : linkNames(collectionIn(model, collection));
  const leftOut = names.filter((name) => !include.some((one) => one.name === name));
  return withHidden(withoutLinks(own, leftOut), record.restricted ?? []);
}

/** A record of several has no IDs of links. Without an error, code would take that for a record without links. */
function withoutLinks<T extends object>(record: T, fields: readonly string[]): T {
  for (const field of fields) {
    Object.defineProperty(record, field, {
      enumerable: false,
      get() {
        throw new TypeError(`${field} holds several links. Name it under "include" to get what it points to.`);
      },
    });
  }
  return record;
}

export const hidden = (fields: readonly string[]) =>
  new RaisedDataError("access.field_denied", "Somebody for whom this runs may not read this field.", fields);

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
