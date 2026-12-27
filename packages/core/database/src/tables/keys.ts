// The keys and indexes of a table (RFC 17 rules 10, 12 to 19, 22 and 23).
import type { foldNumber } from "@unpublished/conditions";
import type { Collection, Field, IndexPart, Ref, SystemField } from "@unpublished/schema";
import type { KeyUse } from "../connect/connect.ts";
import { type Column, comparedColumns } from "./columns.ts";
import { type KeyKind, keyName } from "./names.ts";

export interface Key {
  readonly name: string;
  readonly kind: KeyKind;
  readonly columns: readonly string[];
  readonly target?: string; // the table that a foreign key points to
  readonly onDelete?: "cascade"; // absent: what is pointed to cannot be deleted
}

export interface Table {
  readonly name: string;
  readonly collection: Ref;
  readonly columns: readonly Column[];
  readonly keys: readonly Key[];
  /** Split by month, by the time or the day in this column. It is the last one of the primary key. */
  readonly splitBy?: string;
  /** Only in a table of folded forms (RFC 28): the number of its table of characters. */
  readonly folds?: typeof foldNumber;
  /** Only in a table with links: the relation to several records that they belong to. */
  readonly links?: Ref;
}

/** The column of each. */
export const systemNames: Record<SystemField, string> = {
  id: "id",
  version: "version",
  createdAt: "created_at",
  createdBy: "created_by",
  updatedAt: "updated_at",
  updatedBy: "updated_by",
};

export const key = (kind: KeyKind, table: string, columns: readonly string[], target?: string): Key => ({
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
  const namesOf = namesIn(columns);
  const unique = fields.filter(isUnique).map((field) => key("uq", table, ["workspace_id", ...namesOf(field)]));
  const ofFile = indexesOf(indexes, table, columns);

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

const namesIn =
  (columns: readonly Column[]) =>
  ({ owner, id }: Ref): string[] =>
    columns.filter(({ field }) => field?.owner === owner && field.id === id).map(({ name }) => name);

/** Two with the same columns have the same name, and are one (rule 12). */
export function indexesOf(indexes: Collection["indexes"], table: string, columns: readonly Column[]): Key[] {
  const namesOf = ({ owner, id }: Ref) =>
    comparedColumns(columns.filter(({ field }) => field?.owner === owner && field.id === id)).map(({ name }) => name);
  const listed = indexes.map((parts) => key("ix", table, indexColumns(parts, namesOf)));
  return [...new Map(listed.map((index) => [index.name, index])).values()];
}

/**
 * Finds what a constraint is about, from its name and the table in an error of the server. MariaDB calls each primary
 * key PRIMARY. A name of another table gives nothing.
 */
export function keyOf(tables: readonly Table[]): (constraint: string, table: string) => KeyUse | undefined {
  const uses = new Map(tables.map((table) => [table.name, usesOf(table)]));
  return (constraint, table) => uses.get(table)?.get(constraint);
}

function usesOf({ collection, columns, keys }: Table): Map<string, KeyUse> {
  const fieldOf = new Map(columns.map(({ name, field }) => [name, field]));
  const uses = new Map<string, KeyUse>([["PRIMARY", { collection, fields: [] }]]);
  for (const { name, kind, columns: names } of keys) {
    if (kind !== "ix") {
      uses.set(name, { collection, fields: names.flatMap((column) => fieldOf.get(column) ?? []) });
    }
  }
  return uses;
}

/** Those that MariaDB counts beside the primary key (rule 15). */
export const indexCount = (keys: readonly Key[]): number =>
  keys.filter(({ kind }) => kind === "ix" || kind === "uq").length;

const isUnique = (field: Field) => field.type === "number" || ("unique" in field && field.unique);

function indexColumns(parts: readonly IndexPart[], namesOf: (field: Ref) => string[]): string[] {
  const own = parts.flatMap((part) => ("system" in part ? [systemNames[part.system]] : namesOf(part.field)));
  return ["workspace_id", ...own, ...(own.includes("id") ? [] : ["id"])];
}
