// What stands in the database, to see that nothing was saved or what was.
import type { Forms } from "@unpublished/contracts";
import type { Database, Session, Table } from "@unpublished/database";
import { acme, birch } from "./desk.ts";

/** The same for one workspace, also inside a transaction. */
export async function rowsIn({ build, rows, workspaceId }: Session, tables: readonly Table[]) {
  const all: Record<string, unknown[]> = {};
  for (const { name, columns } of tables) {
    if (columns.some((column) => column.name === "workspace_id")) {
      const shape = Object.fromEntries(columns.map((column): [string, keyof Forms] => [column.name, column.form]));
      const query = build.selectFrom(name).select(Object.keys(shape)).where("workspace_id", "=", workspaceId);
      all[name] = [...(await rows(query, shape))];
    }
  }
  return Object.fromEntries(Object.entries(all).filter(([, found]) => found.length > 0));
}

/** Each row of each table that belongs to a workspace, for both. An empty table is left out. */
export async function everythingIn(database: Database, tables: readonly Table[]) {
  const all: Record<string, unknown[]> = {};
  for (const workspace of [acme, birch]) {
    const own = await database.read(workspace, (session) => rowsIn(session, tables));
    for (const [name, rows] of Object.entries(own)) {
      all[name] = [...(all[name] ?? []), ...rows];
    }
  }
  return all;
}
