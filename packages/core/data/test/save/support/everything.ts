// What stands in the database, to see that nothing was saved or what was.
import type { Forms } from "@unpublished/contracts";
import type { Database, Session, Table } from "@unpublished/database";
import { acme, birch } from "./desk.ts";

/** Each row of each table that belongs to a workspace, for both. An empty table is left out. */
export async function everythingIn(database: Database, tables: readonly Table[]) {
  const all: Record<string, unknown[]> = {};
  const ofWorkspaces = tables.filter(({ columns }) => columns.some(({ name }) => name === "workspace_id"));
  for (const workspace of [acme, birch]) {
    for (const { name, columns } of ofWorkspaces) {
      const shape = Object.fromEntries(columns.map((column): [string, keyof Forms] => [column.name, column.form]));
      const rows = await database.read(workspace, ({ build, rows: ask }: Session) =>
        ask(build.selectFrom(name).select(Object.keys(shape)).where("workspace_id", "=", workspace), shape),
      );
      all[name] = [...(all[name] ?? []), ...rows];
    }
  }
  return Object.fromEntries(Object.entries(all).filter(([, rows]) => rows.length > 0));
}
