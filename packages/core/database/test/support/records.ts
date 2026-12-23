// Writes records as a release does, past the framework, with values that stand in the statement.
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { quoted } from "../../src/tables/tables.ts";
import { idOf } from "./tables.ts";
import { askServer } from "./tables-on-server.ts";

type Values = Readonly<Record<string, string | number | null>>;
const literal = (value: string | number | null) =>
  typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value);

export function recordsOf(database: DatabaseOptions) {
  const name = (one: string) => quoted(database.engine, one);
  const which = (workspace: string, number: number) => `workspace_id = '${workspace}' AND id = '${idOf(number)}'`;
  return {
    /** Only the columns that every collection has, and those of `values`: any other is left to its default. */
    add(table: string, workspace: string, number: number, values: Values = {}) {
      const all: Values = {
        ...{ workspace_id: workspace, id: idOf(number), version: 1, edit_version: 1 },
        ...{ created_at: "2026-12-23 10:00:00", updated_at: "2026-12-23 10:00:00" },
        ...values,
      };
      const columns = Object.keys(all).map(name).join(", ");
      return askServer(
        database,
        `INSERT INTO ${name(table)} (${columns}) VALUES (${Object.values(all).map(literal).join(", ")})`,
      );
    },
    change(table: string, workspace: string, number: number, values: Values) {
      const sets = Object.entries(values).map(([column, value]) => `${name(column)} = ${literal(value)}`);
      return askServer(database, `UPDATE ${name(table)} SET ${sets.join(", ")} WHERE ${which(workspace, number)}`);
    },
    remove: (table: string, workspace: string, number: number) =>
      askServer(database, `DELETE FROM ${name(table)} WHERE ${which(workspace, number)}`),
    all: (table: string) => askServer(database, `SELECT * FROM ${name(table)} ORDER BY workspace_id, id`),
  };
}
