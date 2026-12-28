// The names of tables and columns, which nothing else calculates, and those that no field can have.
import type { Collection, Field } from "../model.ts";

/** What stands behind the name of a field, for each of its columns. Every other type has one column with the bare name. */
const endings: Partial<Record<Field["type"], readonly string[]>> = {
  relation: ["_id"],
  money: ["_amount", "_currency"],
  period: ["_start", "_end"],
  zonedDatetime: ["_local", "_zone", "_utc"],
};

/** The columns that every table of a collection has besides those of its fields. */
export const systemColumns: readonly string[] = [
  "workspace_id",
  "id",
  "version",
  "edit_version",
  "created_at",
  "created_by",
  "updated_at",
  "updated_by",
];

const rooms = [64, 128, 256, 512] as const;

/**
 * For how many characters the column of a `string` with this `max` has room. Never for less than 64: MariaDB keeps a shorter one whole in
 * the row, and then fewer of them fit in a table.
 */
export const roomFor = (max = 512): number => rooms.find((room) => room >= max) ?? 512;

type Named = Pick<Field, "name" | "type"> & { readonly many?: boolean };

export const tableName = ({ name }: Pick<Collection, "name">): string => name.replace(".", "__");

/** None for files and for a relation to several records: these do not stand in the table of their collection. */
export function columnNames({ name, type, many }: Named): readonly string[] {
  if (type === "file" || many === true) {
    return [];
  }
  const column = name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  return (endings[type] ?? [""]).map((ending) => column + ending);
}

const ofFields = [
  ...["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"],
  ...["workspace", "workspaceId", "editVersion", "expectedEditVersion", "restricted", "moreHidden"],
];

/** Every collection has these fields, or an answer uses the name. */
export const isFieldOfFramework = (name: string): boolean => ofFields.includes(name);
