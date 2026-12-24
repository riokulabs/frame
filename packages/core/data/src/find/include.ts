// A list with what its relations bring along: one statement for each relation, at each level (RFC 27 rules 15, 38 and 39).
import type { Access, Principal } from "@unpublished/access";
import type { Part } from "@unpublished/conditions";
import type { FoundRecord, Page, Ref } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import { collectionIn, type Model } from "@unpublished/schema";
import type { LastRecord } from "./mark.ts";
import { pageOf } from "./page.ts";
import type { Included, ReadQuestion } from "./read-question.ts";
import { type Listed, readRows, readSeveral } from "./statement.ts";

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
};
/** `last` is there only if more follow. */
export type Found = Pick<Page, "records" | "more"> & { readonly last?: LastRecord };

export async function listOf(session: Session, place: Place, asked: Asked, ids?: readonly string[]): Promise<Found> {
  const { include, limit, offset = 0, mark } = asked;
  const { wanted, rows, last } = await readRows(session, {
    ...{ ...listedOf(place, asked), offset },
    ...(ids === undefined ? {} : { ids }),
    ...(mark === undefined ? {} : { after: mark }),
  });
  const page = pageOf(wanted, rows, limit);
  const records = await withIncluded(session, place, include, page.records);
  return { ...page, records, ...(last === undefined ? {} : { last }) };
}

export function listedOf({ model, tables, access, bearers, readable }: Place, asked: Asked) {
  const collection = collectionIn(model, asked.collection);
  const table = tables.find((one) => isSame(one.collection, collection));
  if (table === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  const { where, select, sort, include, limit } = asked;
  return {
    ...{ model, collection, tables, table, readable, sort, limit },
    rule: access.ruleOf(bearers, `${collection.name}.read`),
    ...(where === undefined ? {} : { where }),
    ...(select === undefined ? {} : { select: [...select, ...include.flatMap(fieldOf)] }),
  };
}

async function withIncluded(session: Session, place: Place, include: ReadQuestion["include"], of: Page["records"]) {
  let records = of;
  for (const { name, relation, question } of include) {
    records = await ("to" in relation
      ? withTargets(session, place, { name, question }, records)
      : withSeveral(session, place, { name, question, field: relation.from.field }, records));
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
) {
  const ids = [...new Set(records.map((record) => record[name]).filter((id) => typeof id === "string"))];
  if (ids.length === 0) {
    return records;
  }
  const found = await listOf(session, place, { ...question, limit: ids.length }, ids);
  const targets = new Map(found.records.map((target) => [target.id, target]));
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
) {
  if (records.length === 0) {
    return records;
  }
  const link = { field, ids: records.map(({ id }) => id) };
  const { wanted, rows } = await readSeveral(session, listedOf(place, question), link);
  const pages = [...Map.groupBy(rows, ({ parent }) => parent)].map(
    ([parent, own]) => [parent, pageOf(wanted, own, question.limit)] as const,
  );
  const inside = pages.flatMap(([, page]) => page.records);
  const complete = (await withIncluded(session, place, question.include, inside)).slice();
  const lists = new Map(
    pages.map(([parent, page]) => [parent, { ...page, records: complete.splice(0, page.records.length) }]),
  );
  return records.map(
    (record): FoundRecord => ({ ...record, [name]: lists.get(record.id) ?? { records: [], more: false } }),
  );
}
