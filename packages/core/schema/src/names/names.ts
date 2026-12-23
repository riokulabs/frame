// The names of tables and columns (RFC 13 rules 58 to 61). Nothing else calculates them.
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

export const tableName = ({ name }: Pick<Collection, "name">): string => name.replace(".", "__");

export function columnNames({ name, type }: Pick<Field, "name" | "type">): readonly string[] {
  const column = name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  return (endings[type] ?? [""]).map((ending) => column + ending);
}
