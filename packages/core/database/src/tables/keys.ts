// The keys and indexes of a table (RFC 17 rules 10 and 12 to 19).
import type { Collection, Field, IndexPart, Ref, SystemField } from "@unpublished/schema";
import type { Column } from "./columns.ts";
import { type KeyKind, keyName } from "./names.ts";

export interface Key {
  readonly name: string;
  readonly kind: KeyKind;
  readonly columns: readonly string[];
  readonly target?: string; // the table that a foreign key points to
}

export interface Table {
  readonly name: string;
  readonly collection: Ref;
  readonly columns: readonly Column[];
  readonly keys: readonly Key[];
}

const systemNames: Record<SystemField, string> = {
  id: "id",
  version: "version",
  createdAt: "created_at",
  createdBy: "created_by",
  updatedAt: "updated_at",
  updatedBy: "updated_by",
};

const key = (kind: KeyKind, table: string, columns: readonly string[], target?: string): Key => ({
  name: keyName(kind, table, columns),
  kind,
  columns,
  ...(target === undefined ? {} : { target }),
});

const primaryKey = (table: string) => key("pk", table, ["workspace_id", "id"]);

/** One user is a member only once. */
export const memberKeys = (table: string): Key[] => [primaryKey(table), key("uq", table, ["workspace_id", "user_id"])];

/** `tableOf` gives the name of the table of another collection. */
export function keysOf(
  { fields, indexes }: Collection,
  table: string,
  columns: readonly Column[],
  tableOf: (collection: Ref) => string,
): Key[] {
  const namesOf = ({ owner, id }: Ref) =>
    columns.filter(({ field }) => field?.owner === owner && field.id === id).map(({ name }) => name);
  const unique = fields.filter(isUnique).map((field) => key("uq", table, ["workspace_id", ...namesOf(field)]));
  const listed = indexes.map((parts) => key("ix", table, indexColumns(parts, namesOf)));
  // Two with the same columns have the same name (rule 12).
  const ofFile = [...new Map(listed.map((index) => [index.name, index])).values()];

  const relations = fields.flatMap((field) =>
    field.type === "relation" ? namesOf(field).map((column) => ({ column, target: tableOf(field.target) })) : [],
  );
  const begun = new Set([...unique, ...ofFile].map((index) => index.columns[1]));
  const ofRelations = relations
    .filter(({ column }) => !begun.has(column))
    .map(({ column }) => key("ix", table, ["workspace_id", column, "id"]));
  const foreign = relations.map(({ column, target }) => key("fk", table, ["workspace_id", column], target));
  return [primaryKey(table), ...unique, ...ofFile, ...ofRelations, ...foreign];
}

/** Those that MariaDB counts beside the primary key (rule 15). */
export const indexCount = (keys: readonly Key[]): number =>
  keys.filter(({ kind }) => kind === "ix" || kind === "uq").length;

const isUnique = (field: Field) => field.type === "number" || ("unique" in field && field.unique);

function indexColumns(parts: readonly IndexPart[], namesOf: (field: Ref) => string[]): string[] {
  const own = parts.flatMap((part) => ("system" in part ? [systemNames[part.system]] : namesOf(part.field)));
  return ["workspace_id", ...own, ...(own.includes("id") ? [] : ["id"])];
}
