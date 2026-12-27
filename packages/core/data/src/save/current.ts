// A record as it stands in its table, also what whoever changes it may not read (RFC 24 rules 3 and 16).
import type { Principal } from "@unpublished/access";
import type { Forms, Json } from "@unpublished/contracts";
import { stored, type Table } from "@unpublished/database";
import { type Collection, type Field, pointsToSeveral } from "@unpublished/schema";
import { columnsOf, pageOf, readableBy, readRows, valueFrom } from "../find/find.ts";
import type { Place } from "./lock.ts";
import { tableIn } from "./places.ts";
import { linksIn } from "./several-links.ts";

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
  { session, tables }: Pick<Place, "session" | "tables">,
  collection: Collection,
  id: string,
): Promise<Current | undefined> {
  const shape: Record<string, keyof Forms> = {
    ...{ version: "integer", edit_version: "integer", created_at: "datetime", created_by: "id" },
    ...{ updated_at: "datetime", updated_by: "id" },
  };
  const table = tableIn(tables, collection);
  const { columns, forms, valuesIn } = selectionOf(table, collection.fields);
  Object.assign(shape, forms);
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
  const values = new Map(valuesIn(row).map(({ field, value }) => [field, value]));
  for (const field of collection.fields.filter(pointsToSeveral)) {
    values.set(field, [...(await linksIn(session, tables, { collection, id }, field))]);
  }
  return {
    ...{ id, version: Number(row.version), editVersion: Number(row.edit_version) },
    createdAt: String(row.created_at),
    createdBy: textOf(row.created_by),
    updated: { updatedAt: String(row.updated_at), updatedBy: textOf(row.updated_by) },
    values,
  };
}

type Row = Readonly<Record<string, Json | undefined>>;

/** The columns of these fields under names of their own, and how a row with them becomes values again. */
function selectionOf(table: Table, fields: readonly Field[]) {
  const forms: Record<string, keyof Forms> = {};
  const columns: string[] = [];
  const places = fields.map((field, place) => ({
    field,
    names: columnsOf(table, field).map(({ name, form }, index) => {
      const as = `value${place}_${index}`;
      forms[as] = form;
      columns.push(`${name} as ${as}`);
      return as;
    }),
  }));
  const valuesIn = (row: Row) =>
    places.map(({ field, names }) => {
      const [first, second] = names.map((as) => row[as] ?? null);
      return { field, value: valueFrom(field.type, first as never, second as never) };
    });
  return { columns, forms, valuesIn };
}

interface Narrowed {
  /** The column of a link, if the IDs are those of what the records point to. */
  readonly by?: string;
  /** Leaves out what has ended by then. */
  readonly endsAfter?: { readonly column: string; readonly moment: string };
}

/** Some fields of many records, by the ID of each. One that is deleted is not there. */
export async function valuesOf(
  { build, rows, workspaceId }: Place["session"],
  table: Table,
  ids: readonly string[],
  fields: readonly Field[],
  { by = "id", endsAfter }: Narrowed = {},
): Promise<ReadonlyMap<string, readonly { readonly field: Field; readonly value: Json }[]>> {
  if (ids.length === 0) {
    return new Map();
  }
  const { columns, forms, valuesIn } = selectionOf(table, fields);
  const all = build
    .selectFrom(table.name)
    .select(["id", ...columns])
    .where("workspace_id", "=", workspaceId)
    .where(by, "in", ids);
  const later = (column: string, moment: string) =>
    all.where(({ or, eb }) => or([eb(column, "is", null), eb(column, ">", stored("datetime", moment))]));
  const query = endsAfter === undefined ? all : later(endsAfter.column, endsAfter.moment);
  const found = await rows(query, { id: "id", ...forms });
  return new Map(found.map((row) => [String(row.id), valuesIn(row)]));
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
