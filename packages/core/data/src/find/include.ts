// A list with what its relations bring along: one statement for each relation, at each level (RFC 27 rules 15, 38 and 39).
import type { Access, Principal } from "@unpublished/access";
import type { Part } from "@unpublished/conditions";
import type { FoundRecord, Page, Ref } from "@unpublished/contracts";
import type { Session, Table } from "@unpublished/database";
import { collectionIn, type Model, placeIn } from "@unpublished/schema";
import { AnswerSize, type TimesInAnswer, tooManyIn } from "./answer-size.ts";
import { placeOf } from "./expected.ts";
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

/** The records at one place of the answer, and what is known of the whole answer. */
interface Level {
  readonly size: AnswerSize;
  /** The name of the list, or where it stands in `include`. */
  readonly at: string;
  readonly times: TimesInAnswer;
}

export async function listOf(session: Session, place: Place, asked: Asked, ids?: readonly string[]): Promise<Found> {
  const { include, limit, offset = 0, mark } = asked;
  const size = new AnswerSize();
  const at = collectionIn(place.model, asked.collection).name;
  const { wanted, rows, last } = await readRows(session, {
    ...{ ...listedOf(place, asked), offset, limit: limit ?? size.left },
    ...(ids === undefined ? {} : { ids }),
    ...(mark === undefined ? {} : { after: mark }),
  });
  if (limit === undefined && rows.length > size.left) {
    throw tooManyIn(at);
  }
  const page = pageOf(wanted, rows, limit ?? rows.length);
  const times = size.add(page.records, () => 1, at);
  const records = await withIncluded(session, place, include, page.records, { size, at: "", times });
  return { ...page, records, ...(last === undefined ? {} : { last }) };
}

export function listedOf({ model, tables, access, bearers, readable }: Place, asked: Asked) {
  const collection = collectionIn(model, asked.collection);
  const table = tables.find((one) => isSame(one.collection, collection));
  if (table === undefined) {
    throw new TypeError("The model and the tables are not of the same app.");
  }
  const { where, select, sort, include } = asked;
  return {
    ...{ model, collection, tables, table, readable, sort },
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
  for (const { name, relation, question } of include) {
    const here = { ...level, at: placeOf(placeIn(at, "include"), name) };
    records = await ("to" in relation
      ? withTargets(session, place, { name, question }, records, here)
      : withSeveral(session, place, { name, question, field: relation.from.field }, records, here));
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
  const wantedTimes = new Map<string, number>();
  for (const { id, [name]: target } of records) {
    if (typeof target === "string") {
      wantedTimes.set(target, (wantedTimes.get(target) ?? 0) + (times.get(id) ?? 1));
    }
  }
  const ids = [...wantedTimes.keys()];
  if (ids.length === 0) {
    return records;
  }
  const { wanted, rows } = await readRows(session, {
    ...{ ...listedOf(place, question), offset: 0, limit: ids.length, ids },
  });
  const found = pageOf(wanted, rows, ids.length).records;
  const own = size.add(found, ({ id }) => wantedTimes.get(id) ?? 1, at);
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
  { size, at, times }: Level,
) {
  if (records.length === 0) {
    return records;
  }
  const { limit } = question;
  const link = { field, ids: records.map(({ id }) => id), limit, most: size.left };
  const { wanted, rows } = await readSeveral(session, listedOf(place, question), link);
  if (limit === undefined && rows.length > size.left) {
    throw tooManyIn(at);
  }
  const pages = [...Map.groupBy(rows, ({ parent }) => parent)].map(
    ([parent, own]) => [String(parent), pageOf(wanted, own, limit ?? own.length)] as const,
  );
  const inside = pages.flatMap(([, page]) => page.records);
  const parents = pages.flatMap(([parent, page]) => page.records.map(() => parent));
  const own = size.add(inside, (_, index) => times.get(parents[index] ?? "") ?? 1, at);
  const complete = (await withIncluded(session, place, question.include, inside, { size, at, times: own })).slice();
  const lists = new Map(
    pages.map(([parent, page]) => [parent, { ...page, records: complete.splice(0, page.records.length) }]),
  );
  return records.map(
    (record): FoundRecord => ({ ...record, [name]: lists.get(record.id) ?? { records: [], more: false } }),
  );
}
