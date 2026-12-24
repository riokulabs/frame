// Moves a record out of its table into the trash, whole (RFC 25 rules 4, 16 and 17).
import type { Forms, Json } from "@unpublished/contracts";
import { DatabaseError, type Session, stored, type Table } from "@unpublished/database";
import type { Collection, Field, Model } from "@unpublished/schema";
import { DataError } from "../error.ts";
import { columnsOf, valueFrom } from "../find/find.ts";

/** How `values` and `columns` are written. Another way of writing them needs the next number (RFC 24 rule 59). */
const form = 1;

/** Every column of its row, also what whoever deletes it may not read. */
export interface WholeRecord {
  readonly id: string;
  readonly version: number;
  readonly editVersion: number;
  readonly values: ReadonlyMap<Field, Json>;
  /** By the name of the system field. */
  readonly system: Readonly<Record<"createdAt" | "createdBy" | "updatedAt" | "updatedBy", Json>>;
  /** What stands in columns that the model does not have, by their names. */
  readonly others: Readonly<Record<string, Json>>;
}

export async function wholeRecord(
  session: Session,
  table: Table,
  { fields }: Collection,
  id: string,
): Promise<WholeRecord | undefined> {
  const shape = Object.fromEntries(table.columns.map((one): [string, keyof Forms] => [one.name, one.form]));
  const [found] = await session.whole(table.name, [id], shape);
  if (found === undefined) {
    return undefined;
  }
  const { row, others } = found;
  const valueIn = (field: Field) => {
    const [first, second] = columnsOf(table, field).map(({ name }) => row[name]);
    return valueFrom(field.type, first, second);
  };
  const { created_at = null, created_by = null, updated_at = null, updated_by = null } = row;
  return {
    ...{ id, version: Number(row.version), editVersion: Number(row.edit_version), others },
    values: new Map(fields.map((field) => [field, valueIn(field)])),
    system: { createdAt: created_at, createdBy: created_by, updatedAt: updated_at, updatedBy: updated_by },
  };
}

export interface Deleted {
  readonly model: Model;
  readonly table: Table;
  readonly collection: Collection;
  readonly record: WholeRecord;
  /** The ID of the commit. */
  readonly deletion: string;
  readonly at: string;
  /** The one after the deletion. */
  readonly version: number;
}

export async function moveToTrash(session: Session, deleted: Deleted): Promise<void> {
  const { model, table, collection, record, deletion, at, version } = deleted;
  const { build, workspaceId } = session;
  const { id, values, system, others } = record;
  const row = build.deleteFrom(table.name).where("workspace_id", "=", workspaceId).where("id", "=", id);
  const count = await session.run(row).catch((error: unknown) => {
    throw refusedBy(model, error);
  });
  const entry = build.updateTable("sys_record").set({ state: "deleted" });
  const marked = await session.run(entry.where("workspace_id", "=", workspaceId).where("id", "=", id));
  if (count !== 1 || marked !== 1) {
    throw new TypeError("A record that is locked was not there when it was deleted.");
  }
  // The name of a system field has no dot, so it is never that of a field.
  const kept = Object.fromEntries([...values].map(([field, value]) => [`${field.owner}.${field.id}`, value]));
  await session.run(
    build.insertInto("sys_trash").values({
      ...{ workspace_id: workspaceId, record: id, collection: `${collection.owner}.${collection.id}`, deletion },
      ...{ along_with: null, at: stored("datetime", at), version, form },
      values: stored("json", { ...kept, ...system }),
      columns: Object.keys(others).length === 0 ? null : stored("json", others),
    }),
  );
}

/** Tells the collection that points to it, and neither a record nor how many. */
function refusedBy({ collections }: Model, error: unknown): unknown {
  if (!(error instanceof DatabaseError && error.code === "database.reference")) {
    return error;
  }
  const { collection: from } = error;
  const known = collections.find(({ owner, id }) => owner === from?.owner && id === from.id);
  return known === undefined
    ? new DataError("migration.release_too_old", "Only a server of the newer release can delete this record.")
    : new DataError("data.in_use", `A record of ${known.name} points to this one.`);
}
