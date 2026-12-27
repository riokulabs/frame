// Moves records out of their tables into the trash, whole (RFC 25 rules 4, 16, 17 and 20).
import type { Forms, Json } from "@unpublished/contracts";
import { DatabaseError, type Session, stored, type Table, tryAgain } from "@unpublished/database";
import { type Collection, type Field, type Model, pointsToSeveral } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { columnsOf, valueFrom } from "../find/find.ts";
import { linksOfAll, removeLinks, tableIn } from "../save/save.ts";
import { inGroups } from "../statement-size.ts";
import type { Order } from "./order.ts";

/** How `values` and `columns` are written. Another way of writing them needs the next number (RFC 24 rule 59). */
const form = 1;

/** Every column of its row, also what whoever deletes it may not read. */
export interface WholeRecord {
  readonly id: string;
  readonly version: number;
  readonly editVersion: number;
  readonly values: ReadonlyMap<Field, Json>;
  /** By the name of the system field. */
  readonly system: Readonly<Record<"createdAt" | "createdBy" | "updatedAt" | "updatedBy", string | null>>;
  /** What stands in columns that the model does not have, by their names. */
  readonly others: Readonly<Record<string, Json>>;
}

/** By their IDs. One that is not there is not in the answer. Several links stand in no column, so they are not in it either. */
export async function wholeRecords(
  session: Session,
  table: Table,
  { fields }: Collection,
  ids: readonly string[],
): Promise<ReadonlyMap<string, WholeRecord>> {
  const shape = Object.fromEntries(table.columns.map((one): [string, keyof Forms] => [one.name, one.form]));
  const found = await session.whole(table.name, ids, shape);
  return new Map(found.map((one) => [String(one.row.id), wholeRecord(table, fields, one)]));
}

/** With all links of its fields with several, as the trash keeps them. */
export async function withAllLinks(
  session: Session,
  tables: readonly Table[],
  collection: Collection,
  records: ReadonlyMap<string, WholeRecord>,
): Promise<ReadonlyMap<string, WholeRecord>> {
  let all = records;
  for (const field of records.size === 0 ? [] : collection.fields.filter(pointsToSeveral)) {
    const links = await linksOfAll(session, tables, { collection, field, ids: [...records.keys()] });
    const withThese = ([id, one]: [string, WholeRecord]): [string, WholeRecord] => [
      id,
      { ...one, values: new Map(one.values).set(field, [...(links.get(id) ?? [])]) },
    ];
    all = new Map([...all].map(withThese));
  }
  return all;
}

type Found = Awaited<ReturnType<Session["whole"]>>[number];

function wholeRecord(table: Table, fields: readonly Field[], { row, others }: Found): WholeRecord {
  const valueIn = (field: Field) => {
    const [first, second] = columnsOf(table, field).map(({ name }) => row[name]);
    return valueFrom(field.type, first, second);
  };
  const textIn = (column: string) => (typeof row[column] === "string" ? row[column] : null);
  return {
    ...{ id: String(row.id), version: Number(row.version), editVersion: Number(row.edit_version), others },
    values: new Map(fields.map((field) => [field, valueIn(field)])),
    system: {
      ...{ createdAt: textIn("created_at"), createdBy: textIn("created_by") },
      ...{ updatedAt: textIn("updated_at"), updatedBy: textIn("updated_by") },
    },
  };
}

export interface Deleted {
  readonly collection: Collection;
  readonly id: string;
  readonly values: WholeRecord["values"];
  readonly record: WholeRecord;
  /** The version after the deletion. */
  readonly version: number;
  /** The record that took it along. */
  readonly alongWith?: string;
}
interface Deletion {
  readonly model: Model;
  readonly tables: readonly Table[];
  /** The ID of the commit. */
  readonly id: string;
  readonly at: string;
}

/** All of one deletion, in the order in which the rows can leave their tables. */
export async function moveToTrash(session: Session, deletion: Deletion, order: Order<Deleted>): Promise<void> {
  await removeRows(session, deletion, order);
  const all = order.steps.flat();
  const { build, workspaceId } = session;
  const at = stored("datetime", deletion.at);
  const ended = { state: "deleted", ended_at: at };
  const entries = build.updateTable("sys_record").set(ended).where("workspace_id", "=", workspaceId);
  const ids = all.map(({ id }) => id);
  checkCount(await session.run(entries.where("id", "in", ids)), ids);
  const always = { workspace_id: workspaceId, deletion: deletion.id, at, form };
  for (const group of inGroups(all.map(trashOf), ({ values, columns }) => [values, columns])) {
    const rows = group.map(({ values, columns, ...row }) => ({
      ...{ ...always, ...row, values: stored("json", values), columns: columns && stored("json", columns) },
    }));
    await session.run(build.insertInto("sys_trash").values(rows));
  }
}

function trashOf({ collection, id, record, version, alongWith }: Deleted) {
  const { values, system, others } = record;
  // The name of a system field has no dot, so it is never that of a field.
  const kept = Object.fromEntries([...values].map(([field, value]) => [`${field.owner}.${field.id}`, value]));
  return {
    ...{ record: id, collection: `${collection.owner}.${collection.id}`, along_with: alongWith ?? null, version },
    values: { ...kept, ...system },
    columns: Object.keys(others).length === 0 ? null : others,
  };
}

async function removeRows(
  session: Session,
  { model, tables }: Deletion,
  { loosened, steps }: Order<Deleted>,
): Promise<void> {
  const { build, workspaceId } = session;
  // Their links go first, so none of them holds another one of this deletion back.
  for (const [collection, records] of Map.groupBy(steps.flat(), (one) => one.collection)) {
    const ids = records.filter(hasLinks).map(({ id }) => id);
    for (const field of ids.length === 0 ? [] : collection.fields.filter(pointsToSeveral)) {
      await removeLinks(session, tables, { collection, field, ids });
    }
  }
  for (const [field, links] of Map.groupBy(loosened, (one) => one.field)) {
    for (const [collection, records] of Map.groupBy(links, (one) => one.collection)) {
      const table = tableIn(tables, collection);
      const ids = records.map(({ id }) => id);
      const empty = Object.fromEntries(columnsOf(table, field).map(({ name }) => [name, null]));
      const change = build.updateTable(table.name).set(empty).where("workspace_id", "=", workspaceId);
      checkCount(await session.run(change.where("id", "in", ids)), ids);
    }
  }
  for (const step of steps) {
    for (const [collection, records] of Map.groupBy(step, (one) => one.collection)) {
      const ids = records.map(({ id }) => id);
      const rows = build.deleteFrom(tableIn(tables, collection).name).where("workspace_id", "=", workspaceId);
      const count = await session.run(rows.where("id", "in", ids)).catch((error: unknown) => {
        throw refusedBy(model, error);
      });
      checkCount(count, ids);
    }
  }
}

const hasLinks = ({ values }: Deleted) =>
  [...values.values()].some((value) => Array.isArray(value) && value.length > 0);

function checkCount(count: number, ids: readonly string[]): void {
  if (count !== ids.length) {
    throw new TypeError("A record that is locked was not there when it was deleted.");
  }
}

/**
 * All that pointed to it was found and is gone, so somebody added this one in between: the action begins again, and finds
 * it. That helps only if this release knows the relation.
 */
function refusedBy({ collections }: Model, error: unknown): unknown {
  if (!(error instanceof DatabaseError && error.code === "database.reference")) {
    return error;
  }
  const { collection: from } = error;
  return collections.some(({ owner, id }) => owner === from?.owner && id === from.id)
    ? tryAgain()
    : new RaisedDataError("migration.release_too_old", "Only a server of the newer release can delete this record.");
}
