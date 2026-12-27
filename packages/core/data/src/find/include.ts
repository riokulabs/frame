// A list with what its relations bring along: one statement for each relation, at each level (RFC 27 rules 15, 38 and 39).
import type { Access, Principal } from "@unpublished/access";
import type { Part } from "@unpublished/conditions";
import type { FoundRecord, Page, Ref } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import { collectionIn, type Model, placeIn, pointsToSeveral } from "@unpublished/schema";
import { AnswerSize, type CountedRecords, type TimesInAnswer } from "./answer-size.ts";
import { placeOf } from "./expected.ts";
import { isOpen, most } from "./limits.ts";
import type { LastRecord } from "./mark.ts";
import { pageOf } from "./page.ts";
import type { Included, ReadQuestion } from "./read-question.ts";
import { withIds, withLists } from "./several-links.ts";
import {
  hasTexts,
  type Link,
  type Listed,
  readRows,
  readSeveral,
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
  /**
   * What a field with several links gives without an `include`. "ids" is for a record that somebody asked for alone. "rights"
   * gives nothing, and names the field under `restricted` if it may not be read. Absent: the answer does not have it.
   */
  readonly several?: "ids" | "rights" | undefined;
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
  const { include, limit, offset = 0, mark, several } = asked;
  const size = new AnswerSize(!isOpen(asked));
  const listed = { ...listedOf(place, asked), ...(ids && { ids }), ...(mark && { after: mark }) };
  const about = { place: collectionIn(place.model, asked.collection).name, timesOf: () => 1 };
  const taken = ({ wanted, rows }: Read) => ({ ...about, wanted, ...pageOf(wanted, rows, limit ?? rows.length) });
  const read = await readFitting(size, listed, { most: limit, taken }, (some, rows) =>
    readRows(session, { ...some, offset, limit: limit ?? rows - 1 }),
  );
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
  const read = await readFitting(size, listedOf(place, question), { most, taken, others }, (some, rows) =>
    readSeveral(session, some, { ...link, limit, ...(!size.isLimited && { rows }) }),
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
 * Reads a list that fits into what is left of the answer, or refuses it. If it is long and can have long texts, their sizes are
 * read first: so the server never sends more than fits. A list of 200 stays one statement.
 */
async function readFitting<R extends Read>(
  size: AnswerSize,
  listed: Unlimited,
  { most: atMost = Number.POSITIVE_INFINITY, taken, others = 0 }: HowMany,
  read: (listed: Unlimited, rows: number) => Promise<R>,
): Promise<R> {
  const rows = size.left + others + 1;
  if (size.isLimited || atMost <= most.limit || !hasTexts(listed)) {
    return read(listed, rows);
  }
  const first = await read(listed, most.limit + 1);
  if (first.rows.length <= most.limit) {
    return first;
  }
  size.check(taken(await read({ ...listed, onlySizes: true }, rows)));
  return read(listed, rows);
}
