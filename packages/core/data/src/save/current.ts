// A record as it stands in its table, also what whoever changes it may not read (RFC 24 rules 3 and 16).
import type { Principal } from "@unpublished/access";
import type { Forms, Json } from "@unpublished/contracts";
import type { Table } from "@unpublished/database";
import type { Collection, Field } from "@unpublished/schema";
import { columnsOf, pageOf, readableBy, readRows, valueFrom } from "../find/find.ts";
import type { Place } from "./lock.ts";
import { tableIn } from "./places.ts";

export interface Current {
  readonly id: string;
  readonly version: number;
  readonly editVersion: number;
  /** By field, in the order of `fields`. */
  readonly values: ReadonlyMap<Field, Json>;
  readonly createdAt: string;
  readonly createdBy: string | null;
  readonly updated: { readonly updatedAt: string; readonly updatedBy: string | null };
}

/** Nothing here says what somebody may read, so none of it goes into an answer or an error. */
export async function currentOf(
  { session }: Pick<Place, "session">,
  table: Table,
  id: string,
  fields: readonly Field[],
): Promise<Current | undefined> {
  const shape: Record<string, keyof Forms> = {
    ...{ version: "integer", edit_version: "integer", created_at: "datetime", created_by: "id" },
    ...{ updated_at: "datetime", updated_by: "id" },
  };
  const columns: string[] = [];
  const places = fields.map((field, place) =>
    columnsOf(table, field).map(({ name, form }, index) => {
      const as = `value${place}_${index}`;
      shape[as] = form;
      columns.push(`${name} as ${as}`);
      return as;
    }),
  );
  const [row] = await session.rows(
    session.build
      .selectFrom(table.name)
      .select(["version", "edit_version", "created_at", "created_by", "updated_at", "updated_by", ...columns])
      .where("workspace_id", "=", session.workspaceId)
      .where("id", "=", id),
    shape,
  );
  if (row === undefined) {
    return undefined;
  }
  const valueAt = (field: Field, place: number) => {
    const [first, second] = (places[place] ?? []).map((as) => row[as] ?? null);
    return valueFrom(field.type, first, second);
  };
  return {
    ...{ id, version: Number(row.version), editVersion: Number(row.edit_version) },
    createdAt: String(row.created_at),
    createdBy: textOf(row.created_by),
    updated: { updatedAt: String(row.updated_at), updatedBy: textOf(row.updated_by) },
    values: new Map(fields.map((field, place) => [field, valueAt(field, place)])),
  };
}

const textOf = (value: unknown) => (typeof value === "string" ? value : null);

/** The names of the fields that one of them may not read on this record. Nothing if one may not read the record. */
export async function restrictedIn(
  { model, tables, access, session }: Omit<Place, "catalog">,
  {
    collection,
    id,
    bearers,
  }: { readonly collection: Collection; readonly id: string; readonly bearers: readonly Principal[] },
): Promise<ReadonlySet<string> | undefined> {
  const rule = access.ruleOf(bearers, `${collection.name}.read`);
  if (rule.never) {
    return undefined;
  }
  const { wanted, rows } = await readRows(session, {
    ...{ collection, tables, table: tableIn(tables, collection), rule, limit: 1, offset: 0 },
    ...{ model, ids: [id], sort: [] },
    readable: readableBy({ model, access }, bearers),
  });
  const [record] = pageOf(wanted, rows, 1).records;
  return record && new Set(record.restricted ?? []);
}
