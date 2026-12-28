// A list with what its relations bring along: one statement for each relation, at each level (RFC 27 rules 15, 38 and 39).
import type { Access, Principal } from "@unpublished/access";
import type { Part } from "@unpublished/conditions";
import type { FoundRecord, Page, Ref } from "@unpublished/contracts";
import { held, type Session, type Table, tryAgain } from "@unpublished/database";
import { collectionIn, type Model, placeIn, pointsToSeveral } from "@unpublished/schema";
import type { Guess } from "../who/who.ts";
import { AnswerSize, type CountedRecords, type TimesInAnswer } from "./answer-size.ts";
import { placeOf } from "./expected.ts";
import { most, mostAtFirst } from "./limits.ts";
import { noteLong, wasLong } from "./long-before.ts";
import type { LastRecord } from "./mark.ts";
import { orderOf } from "./order.ts";
import { pageOf } from "./page.ts";
import type { Included, ReadQuestion } from "./read-question.ts";
import { withIds, withLists } from "./several-links.ts";
import {
  type Link,
  type Listed,
  readRows,
  readSeveral,
  textsIn,
  type Unlimited,
  type Values,
  type Wanted,
} from "./statement.ts";

export interface Place {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Pick<Access, "ruleOf">;
  /** Each of them has to be allowed. */
  readonly bearers: readonly Principal[];
  readonly readable: Listed["readable"];
}
type Asked = Pick<ReadQuestion, "collection" | "where" | "select" | "sort" | "include" | "limit" | "offset"> & {
  /** The last record of the page before. */
  readonly mark?: LastRecord;
  /** The first statement says whether it is right. */
  readonly guess?: Guess;
  /**
   * What a field with several links gives without an `include`. "ids" is for a record that somebody asked for alone. "rights"
   * gives nothing, and names the field under `restricted` if it may not be read. Absent: the answer does not have it.
   */
  readonly several?: "ids" | "rights" | undefined;
  /** The question is for the next page of this loop. */
  readonly loop?: object | undefined;
};
/** `last` is there only if more follow. */
export type Found = Pick<Page, "records" | "more"> & { readonly last?: LastRecord };

/** The records at one place of the answer, and what is known of the whole answer. */
interface Level {
  readonly size: AnswerSize;
  /** The name of the list, or where it stands in `include`. */
  readonly at: string;
  readonly times: TimesInAnswer;
}

export async function listOf(session: Session, place: Place, asked: Asked, ids?: readonly string[]): Promise<Found> {
  const { include, limit, offset = 0, mark, several, loop, guess } = asked;
  const size = new AnswerSize(loop);
  const listed = {
    ...{ ...listedOf(place, asked), ...(guess && { guess }) },
    ...{ ...(ids && { ids }), ...(mark && { after: mark }) },
  };
  const about = { place: collectionIn(place.model, asked.collection).name, timesOf: () => 1, isFirstFree: true };
  const taken = ({ wanted, rows }: Read) => ({ ...about, wanted, ...pageOf(wanted, rows, limit ?? rows.length) });
  const read = await readFitting(session, size, listed, { most: limit, taken }, (some, rows) =>
    readRows(session, { ...some, offset, limit: limit ?? rows - 1 }),
  );
  if (textsIn(listed).length > 0) {
    noteLong(place.model, aboutTexts(session.workspaceId, listed, limit), read.hadLong === true);
  }
  const page = taken(read);
  const times = size.add(page);
  const brought = await withIncluded(session, place, include, page.records, { size, at: "", times });
  const alone = several === "ids" ? idsIn(place, asked) : undefined;
  const records =
    alone === undefined || alone.fields.length === 0
      ? brought
      : await Promise.all(brought.map((record) => withIds(session, place, alone, record)));
  return { records, more: page.more, ...(read.last === undefined ? {} : { last: read.last }) };
}

/**
 * Whether one statement gives the whole answer (RFC 81 rule 16). It is certain but for very long texts: if there are some, the
 * second statement makes all of it run in a transaction.
 */
export function isOneStatement(
  place: Place,
  asked: Asked & Pick<ReadQuestion, "count" | "strong">,
  workspaceId: string,
): boolean {
  const { include, limit, offset, mark, several, count, strong } = asked;
  if (limit === undefined || include.length > 0 || count !== undefined || strong) {
    return false;
  }
  const listed = { ...listedOf(place, asked), ...(mark && { after: mark }) };
  const mayBeLong = textsIn(listed).length > 0 && wasLong(place.model, aboutTexts(workspaceId, listed, limit));
  const values = mark && [...mark.values, mark.id].map((value) => held(value));
  return (
    !mayBeLong &&
    (several !== "ids" || idsIn(place, asked).fields.length === 0) &&
    orderOf({ ...listed, isFirst: (offset ?? 0) === 0, ...(values && { mark: values }) }).halves.length === 1
  );
}

const aboutTexts = (workspaceId: string, listed: Unlimited, limit: number | undefined) => ({
  ...{ workspaceId, collection: listed.collection, limit },
  texts: textsIn(listed).map((part) => JSON.stringify(part)),
});

/** The fields with several links that this record gives as IDs: those that were asked for, and that no `include` brings along. */
function idsIn({ model }: Pick<Place, "model">, { collection: ref, select, include }: Asked) {
  const collection = collectionIn(model, ref);
  const isWanted = (field: Ref) => select === undefined || select.some((part) => "id" in part && isSame(part, field));
  const isBrought = (field: Ref) =>
    include.some(({ links, relation }) => links && "to" in relation && isSame(relation.to, field));
  return {
    collection,
    fields: collection.fields.filter((one) => pointsToSeveral(one) && isWanted(one) && !isBrought(one)),
  };
}

export function listedOf({ model, tables, access, bearers, readable }: Place, asked: Asked) {
  const collection = collectionIn(model, asked.collection);
  const table = tables.find((one) => isSame(one.collection, collection));
  if (table === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  const { where, select, sort, include, several } = asked;
  return {
    ...{ model, collection, tables, table, readable, sort },
    ...(several === undefined && {
      links: include.flatMap(({ links, relation }) => (links && "to" in relation ? [links.field] : [])),
    }),
    rule: access.ruleOf(bearers, `${collection.name}.read`),
    ...(where === undefined ? {} : { where }),
    ...(select === undefined ? {} : { select: [...select, ...include.flatMap(fieldOf)] }),
  };
}

async function withIncluded(
  session: Session,
  place: Place,
  include: ReadQuestion["include"],
  of: Page["records"],
  { at, ...level }: Level,
) {
  let records = of;
  for (const { name, relation, question, links } of include) {
    const here = { ...level, at: placeOf(placeIn(at, "include"), name) };
    if (links !== undefined) {
      const isOwn = "to" in relation;
      const through = { field: links.field, through: { holder: links.holder, isOwn } };
      records = await withLists(session, place, { name, links, isOwn }, records, (ids) =>
        listsOf(session, place, question, { ...through, ids }, here),
      );
    } else {
      records = await ("to" in relation
        ? withTargets(session, place, { name, question }, records, here)
        : withSeveral(session, place, { name, question, field: relation.from.field }, records, here));
    }
  }
  return records;
}

/** What a relation brings along needs the right to the relation itself, so it is read too. */
const fieldOf = ({ relation }: Included): Part[] => ("to" in relation ? [relation.to] : []);

const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;

/** The page shows the ID of a target only to those who may read it. Each target is asked for once. */
async function withTargets(
  session: Session,
  place: Place,
  { name, question }: Pick<Included, "name" | "question">,
  records: Page["records"],
  { size, at, times }: Level,
) {
  const timesOf = new Map<string, number>();
  // One that stands in several lists has the sum of all in `times`.
  for (const { id, [name]: target } of new Map(records.map((record) => [record.id, record])).values()) {
    if (typeof target === "string") {
      timesOf.set(target, (timesOf.get(target) ?? 0) + (times.get(id) ?? 1));
    }
  }
  const ids = [...timesOf.keys()];
  if (ids.length === 0) {
    return records;
  }
  const about = { place: at, timesOf: ({ id }: FoundRecord) => timesOf.get(id) ?? 1 };
  const taken = ({ wanted, rows }: Read) => ({ ...about, wanted, records: pageOf(wanted, rows, ids.length).records });
  const read = await readFitting(
    session,
    size,
    { ...listedOf(place, question), ids },
    { most: ids.length, taken },
    (some, rows) => readRows(session, { ...some, offset: 0, limit: Math.min(ids.length, rows - 1) }),
  );
  const found = taken(read);
  const own = size.add(found);
  const complete = await withIncluded(session, place, question.include, found.records, { size, at, times: own });
  const targets = new Map(complete.map((target) => [target.id, target]));
  return records.map((record): FoundRecord => {
    const id = record[name];
    // It can have been deleted or hidden since the page was read.
    return typeof id === "string" ? { ...record, [name]: targets.get(id) ?? { unavailable: true } } : record;
  });
}

/** Each record of the page gets a list of its own. What the lists bring along is asked for once for all of them. */
async function withSeveral(
  session: Session,
  place: Place,
  { name, question, field }: Pick<Included, "name" | "question"> & { readonly field: Ref },
  records: Page["records"],
  level: Level,
) {
  if (records.length === 0) {
    return records;
  }
  const lists = await listsOf(session, place, question, { field, ids: records.map(({ id }) => id) }, level);
  return records.map(
    (record): FoundRecord => ({ ...record, [name]: lists.get(record.id) ?? { records: [], more: false } }),
  );
}

/** By the ID of the record that each list belongs to. One without a list has none. */
async function listsOf(
  session: Session,
  place: Place,
  question: ReadQuestion,
  link: Omit<Link, "limit" | "rows">,
  { size, at, times }: Level,
) {
  const { limit } = question;
  const pagesIn = ({ wanted, rows }: Read) =>
    [...Map.groupBy(rows, ({ parent }) => parent)].map(
      ([parent, own]) => [String(parent), pageOf(wanted, own, limit ?? own.length)] as const,
    );
  const taken = (read: Read) => {
    const counted = pagesIn(read).flatMap(([parent, { records }]) =>
      records.map((record) => ({ record, times: times.get(parent) ?? 1 })),
    );
    return {
      ...{ place: at, wanted: read.wanted, records: counted.map(({ record }) => record) },
      timesOf: (_: FoundRecord, index: number) => counted[index]?.times ?? 1,
    };
  };
  const most = limit === undefined ? undefined : limit * link.ids.length;
  // With a limit, each list gives one row more, and those stand behind all that count.
  const others = limit === undefined ? 0 : link.ids.length;
  const read = await readFitting(session, size, listedOf(place, question), { most, taken, others }, (some, rows) =>
    // The limits of the lists see to it that no more come, if all of them together fit.
    readSeveral(session, some, { ...link, limit, ...((most === undefined || most > size.left) && { rows }) }),
  );
  const pages = pagesIn(read);
  const inside = pages.flatMap(([, page]) => page.records);
  const own = size.add(taken(read));
  const complete = (await withIncluded(session, place, question.include, inside, { size, at, times: own })).slice();
  return new Map(
    pages.map(([parent, page]) => [parent, { ...page, records: complete.splice(0, page.records.length) }]),
  );
}

interface Read {
  readonly wanted: readonly Wanted[];
  readonly rows: readonly Values[];
}
interface HowMany {
  /** At most as many records come. Absent: nobody knows. */
  readonly most: number | undefined;
  /** What of it counts. */
  readonly taken: (read: Read) => CountedRecords;
  /** Rows that come besides and do not count. */
  readonly others?: number;
}

/**
 * Reads a list that fits into what is left of the answer, or refuses it. Of a long text only the size comes at first. The long ones
 * follow in a second statement once it is known that they fit, so the database never sends more than that. A list with short texts
 * stays one statement.
 */
async function readFitting<R extends Read>(
  session: Session,
  size: AnswerSize,
  listed: Unlimited,
  { most: atMost, taken, others = 0 }: HowMany,
  read: (listed: Unlimited, rows: number) => Promise<R>,
): Promise<R & { readonly hadLong?: true }> {
  const rows = size.left + others + 1;
  const texts = textsIn(listed);
  if (texts.length === 0) {
    return read(listed, rows);
  }
  const readShort = async (given: number, asked: number) => {
    const bytes = Math.floor(mostAtFirst / (given * texts.length));
    return { ...(await read({ ...listed, texts: { only: "short", bytes } }, asked)), bytes };
  };
  let found: R & { readonly bytes: number };
  if (atMost === undefined) {
    // Nobody knows how many there are. Most lists are short.
    found = await readShort(most.limit + 1, most.limit + 1);
    if (found.rows.length > most.limit) {
      found = await readShort(rows, rows);
    }
  } else {
    found = await readShort(Math.min(rows, atMost + Math.max(others, 1)), rows);
  }
  const sized = { ...found, rows: found.rows.map((row) => withSizes(found.wanted, row)) };
  const counted = taken(sized);
  size.check(counted);
  const names = counted.wanted.flatMap(({ name, size: own }) => (own === undefined ? [] : [name]));
  const isLong = (record: FoundRecord) => names.some((name) => typeof record[name] === "number");
  const ids = [...new Set(counted.records.filter(isLong).map(({ id }) => id))];
  if (ids.length === 0) {
    return sized;
  }
  const { where: _where, after: _after, guess: _guess, ...rest } = listed;
  const long = await readRows(session, {
    ...{ ...rest, ids, select: texts, links: [], sort: [], offset: 0, limit: ids.length },
    texts: { only: "long", bytes: found.bytes },
  });
  return { ...sized, rows: withLongTexts(sized, long, new Set(ids)), hadLong: true };
}

/** In the place of a long text stands its size. */
const withSizes = (wanted: readonly Wanted[], row: Values): Values => ({
  ...row,
  ...Object.fromEntries(
    wanted.flatMap(({ columns: [column], size }) =>
      column !== undefined && size !== undefined && typeof row[size] === "number" ? [[column, row[size]]] : [],
    ),
  ),
});

/** In the place of each size its text. The rows that no answer has keep theirs. */
function withLongTexts({ wanted, rows }: Read, long: Read, ids: ReadonlySet<string>): readonly Values[] {
  const texts = new Map(long.rows.map((row) => [row["id"], row]));
  const columnOf = new Map(long.wanted.map(({ name, columns }) => [name, columns[0] ?? ""]));
  const places = wanted.flatMap(({ name, columns: [column], size }) =>
    column === undefined || size === undefined ? [] : [{ column, from: columnOf.get(name) ?? "" }],
  );
  return rows.map((row) => {
    if (!ids.has(String(row["id"]))) {
      return row;
    }
    const found = texts.get(row["id"]);
    const own = places
      .filter(({ column }) => typeof row[column] === "number")
      .map(({ column, from }) => [column, found?.[from] ?? null] as const);
    // Somebody changed, hid or deleted it between the two statements. Half of the old record and half of the new one is neither.
    if (found?.["version"] !== row["version"] || own.some(([, text]) => text === null)) {
      throw tryAgain();
    }
    return { ...row, ...Object.fromEntries(own) };
  });
}
