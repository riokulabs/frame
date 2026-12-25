// Gives records that are there the fill value of a migration (RFC 19 rules 31 to 35, RFC 24 rule 45, RFC 28 rule 12).
import type { Json } from "@unpublished/contracts";
import { type Database, type FillTask, newIdAt, type Session, type Table } from "@unpublished/database";
import type { Model } from "@unpublished/schema";
import { writeHistory } from "../history/history.ts";
import { columnsOf } from "./columns.ts";
import { asSaved } from "./content.ts";
import { changeAllFolds } from "./folds.ts";
import { tableIn } from "./places.ts";

/** The tables as they are while the migration of this model runs: a later one may add more columns. */
export interface FillPlace {
  readonly database: Database;
  readonly model: Model;
  readonly tables: readonly Table[];
}

const action = "core.migration.fill";
/** The limits of a request do not hold for a run (RFC 19 rule 26). */
const statementMs = 60_000;

/**
 * In one transaction, and only those that are still empty. It asks for no right and no state, because no person changes
 * the record: only `version` rises, so whoever has it open can still save.
 */
export async function fillRecords({ database, model, tables }: FillPlace, task: FillTask): Promise<void> {
  const isSame = (one: { owner: string; id: string }, ref: { owner: string; id: string }) =>
    one.owner === ref.owner && one.id === ref.id;
  const collection = model.collections.find((one) => isSame(one, task.collection));
  const field = collection?.fields.find((one) => isSame(one, task.field));
  if (collection === undefined || field === undefined) {
    throw new TypeError("The fill value and the model are not of the same migration.");
  }
  const table = tableIn(tables, collection);
  const filled = { field, value: asSaved(field, task.value) };
  const work = async (session: Session) => {
    const { build, workspaceId } = session;
    // Only now, with a statement that begins after the lock: what the older release saved while this waited counts.
    const found = await emptyOf(session, table, filled, await session.lock(table.name, task.ids));
    if (found.length === 0) {
      return;
    }
    const ids = found.map((one) => one.id);
    await session.run(
      build
        .updateTable(table.name)
        .set(({ eb }) => ({ ...columnsOf(table, [filled]), version: eb("version", "+", 1) }))
        .where("workspace_id", "=", workspaceId)
        .where("id", "in", ids),
    );
    await changeAllFolds(session, tables, { collection, ids, filled: [filled] });
    const now = await session.now();
    const newId = () => newIdAt(new Date(now));
    const head = { id: newId(), now, newId, action, cause: "migration", caller: "" } as const;
    const fields = [{ field, old: null, now: filled.value as Json }];
    await writeHistory(
      session,
      head,
      [{ name: action }],
      found.map((one) => ({ collection, id: one.id, kind: "update", version: one.version + 1, part: 0, fields })),
    );
  };
  await database.transaction(task.workspaceId, work, { statementMs });
}

async function emptyOf(
  { build, rows, workspaceId }: Session,
  table: Table,
  filled: Parameters<typeof columnsOf>[1][number],
  ids: readonly string[],
) {
  if (ids.length === 0) {
    return [];
  }
  const query = build
    .selectFrom(table.name)
    .select(["id", "version"])
    .where("workspace_id", "=", workspaceId)
    .where("id", "in", ids);
  // A value of several columns has none of them, or the first one.
  const [first = ""] = Object.keys(columnsOf(table, [filled]));
  const found = await rows(query.where(first, "is", null).orderBy("id"), { id: "id", version: "integer" });
  return found.map(({ id, version }) => ({ id: String(id), version: Number(version) }));
}
