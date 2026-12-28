// Writes the folded forms of the texts of a record, by which a search finds it (RFC 28 rules 9 to 16).
import { fold, foldNumber } from "@unpublished/conditions";
import type { Session, Table } from "@unpublished/database";
import type { Collection } from "@unpublished/schema";
import { atOnce, type Put } from "../held-writes.ts";
import { columnsOf } from "./columns.ts";
import type { Filled } from "./content.ts";
import { tableIn } from "./places.ts";
import { updateEach } from "./update-each.ts";

type Text = Pick<Filled, "field" | "value">;
interface OfRecord {
  readonly collection: Collection;
  readonly id: string;
  readonly filled: readonly Text[];
}
interface Writing {
  readonly session: Session;
  readonly tables: readonly Table[];
  readonly put: Put;
}

/**
 * `filled` has the same fields for each of them, and all that have a value. The row is there also if all texts are empty. A collection
 * that has lost its last text still has the table, and gets no row there.
 */
export async function addFolds(
  { session, tables, put }: Writing,
  collection: Collection,
  records: readonly Omit<OfRecord, "collection">[],
) {
  const folds = foldsOf(tables, collection);
  if (folds?.columns.some(({ field }) => field !== undefined)) {
    const rows = records.map(({ id, filled }) => ({
      ...{ workspace_id: session.workspaceId, id },
      ...columnsOf(folds, filled.flatMap(folded)),
    }));
    await put({ into: folds.name, query: session.build.insertInto(folds.name).values(rows), values: rows });
  }
}

/** The lock of the record covers this row too. If no short text changes, nothing is sent (rule 13). */
export const changeFolds = (writing: Writing, { id, ...change }: OfRecord) =>
  changeAllFolds(writing.session, writing.tables, { ...change, ids: [id] }, writing.put);

/** Other texts for each of many records, which are locked and written already. */
export async function changeFoldsOfEach(
  session: Session,
  tables: readonly Table[],
  collection: Collection,
  records: readonly Omit<OfRecord, "collection">[],
): Promise<void> {
  const folds = foldsOf(tables, collection);
  if (folds === undefined) {
    return;
  }
  const rows = records
    .map(({ id, filled }) => ({ id, values: columnsOf(folds, filled.flatMap(folded)) }))
    .filter(({ values }) => Object.keys(values).length > 0);
  const count = await updateEach(session, folds.name, rows);
  if (count < rows.length) {
    await addMissing(session, tables, { collection, ids: rows.map(({ id }) => id) }, count);
  }
}

/** The same texts for many records, which are locked and written already. */
export async function changeAllFolds(
  session: Session,
  tables: readonly Table[],
  { collection, ids, filled }: Omit<OfRecord, "id"> & { readonly ids: readonly string[] },
  put: Put = atOnce(session),
) {
  const folds = foldsOf(tables, collection);
  const values = folds && columnsOf(folds, filled.flatMap(folded));
  if (folds === undefined || values === undefined || Object.keys(values).length === 0) {
    return;
  }
  const { build, workspaceId } = session;
  const change = build.updateTable(folds.name).set(values).where("workspace_id", "=", workspaceId);
  const [only = "", ...others] = ids;
  await put({
    ...{ into: folds.name, values },
    query: others.length === 0 ? change.where("id", "=", only) : change.where("id", "in", ids),
    async onCount(count, plain) {
      if (count < ids.length) {
        await addMissing(plain, tables, { collection, ids }, count);
      }
    },
  });
}

/** An older release has made some of these records, and the migration has not come to them yet. */
async function addMissing(
  session: Session,
  tables: readonly Table[],
  { collection, ids }: Pick<OfRecord, "collection"> & { readonly ids: readonly string[] },
  count: number,
): Promise<void> {
  const folds = foldsOf(tables, collection);
  if (folds === undefined) {
    return;
  }
  const { build, workspaceId } = session;
  const query = build.selectFrom(folds.name).select("id").where("workspace_id", "=", workspaceId);
  const found = count === 0 ? [] : await session.rows(query.where("id", "in", ids), { id: "id" });
  const there = new Set(found.map(({ id }) => id));
  for (const id of ids.filter((one) => !there.has(one))) {
    const all = await textsOf(session, tables, { collection, id });
    await addFolds({ session, tables, put: atOnce(session) }, collection, [{ id, filled: all }]);
  }
}

/** Every short text of a record as it is saved by now. */
async function textsOf(
  { build, rows, workspaceId }: Session,
  tables: readonly Table[],
  { collection, id }: Omit<OfRecord, "filled">,
): Promise<Text[]> {
  const table = tableIn(tables, collection);
  const texts = collection.fields.flatMap((field) => {
    const column = table.columns.find((one) => one.field?.owner === field.owner && one.field.id === field.id);
    return field.type === "string" && column !== undefined ? [{ field, column: column.name }] : [];
  });
  const shape = Object.fromEntries(texts.map(({ column }): [string, "text"] => [column, "text"]));
  const query = build.selectFrom(table.name).select(Object.keys(shape));
  const [row] = await rows(query.where("workspace_id", "=", workspaceId).where("id", "=", id), shape);
  return texts.map(({ field, column }) => ({ field, value: row?.[column] ?? null }));
}

const foldsOf = (tables: readonly Table[], collection: Collection) =>
  tables.find((one) => one.folds === foldNumber && isOf(one, collection));
const isOf = ({ collection: { owner, id } }: Table, collection: Collection) =>
  owner === collection.owner && id === collection.id;

/** Only a short text has a folded form (RFC 28 rule 9). */
const folded = (one: Text): Text[] =>
  one.field.type === "string" ? [{ ...one, value: one.value === null ? null : fold(String(one.value)) }] : [];
