// A list with what its relations bring along: one statement for each relation, at each level (RFC 27 rules 15, 38 and 39).
import type { Access, Principal } from "@unpublished/access";
import type { Part } from "@unpublished/conditions";
import type { FoundRecord, Page, Ref } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import { collectionIn, type Model, placeIn, pointsToSeveral } from "@unpublished/schema";
import { AnswerSize, type TimesInAnswer } from "./answer-size.ts";
import { placeOf } from "./expected.ts";
import { isOpen } from "./limits.ts";
import type { LastRecord } from "./mark.ts";
import { pageOf } from "./page.ts";
import type { Included, ReadQuestion } from "./read-question.ts";
import { withIds, withLists } from "./several-links.ts";
import { type Link, type Listed, readRows, readSeveral } from "./statement.ts";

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
  const { wanted, rows, last } = await readRows(session, {
    ...{ ...listedOf(place, asked), offset, limit: limit ?? size.left },
    ...(ids === undefined ? {} : { ids }),
    ...(mark === undefined ? {} : { after: mark }),
  });
  const page = pageOf(wanted, rows, limit ?? rows.length);
  const times = size.add(page.records, () => 1, collectionIn(place.model, asked.collection).name);
  const brought = await withIncluded(session, place, include, page.records, { size, at: "", times });
  const alone = several === "ids" ? idsIn(place, asked) : undefined;
  const records =
    alone === undefined || alone.fields.length === 0
      ? brought
      : await Promise.all(brought.map((record) => withIds(session, place, alone, record)));
  return { ...page, records, ...(last === undefined ? {} : { last }) };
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
  const listed = { ...listedOf(place, question), offset: 0, limit: ids.length, ids };
  const { wanted, rows } = await readRows(session, listed);
  const found = pageOf(wanted, rows, ids.length).records;
  const own = size.add(found, ({ id }) => timesOf.get(id) ?? 1, at);
  const complete = await withIncluded(session, place, question.include, found, { size, at, times: own });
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
  link: Omit<Link, "limit" | "most" | "isLimited">,
  { size, at, times }: Level,
) {
  const { limit } = question;
  const { wanted, rows } = await readSeveral(session, listedOf(place, question), {
    ...{ ...link, limit },
    ...{ most: size.left, isLimited: size.isLimited },
  });
  const pages = [...Map.groupBy(rows, ({ parent }) => parent)].map(
    ([parent, own]) => [String(parent), pageOf(wanted, own, limit ?? own.length)] as const,
  );
  const inside = pages.flatMap(([, page]) => page.records);
  const parents = pages.flatMap(([parent, page]) => page.records.map(() => parent));
  const own = size.add(inside, (_, index) => times.get(parents[index] ?? "") ?? 1, at);
  const complete = (await withIncluded(session, place, question.include, inside, { size, at, times: own })).slice();
  return new Map(
    pages.map(([parent, page]) => [parent, { ...page, records: complete.splice(0, page.records.length) }]),
  );
}
