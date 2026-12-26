// What a test has stored, for whoever compares two databases. It also knows who brings an action or a collection.
import { type DatabaseOptions, openDatabase, storedNames, tablesOf } from "@unpublished/database";
import type { PreparedApp } from "@unpublished/runtime";
import { comparedTables, connections, type StoredTable, storedIn } from "../stored.ts";
import type { Seen } from "./heard.ts";

/** `keep` reads what somebody still wants to see, before the database goes away. */
export function seenIn(
  { model, history, actions }: Pick<PreparedApp, "model" | "history" | "actions">,
  options: DatabaseOptions,
): Seen & { keep(): Promise<void> } {
  const asked = new Set<string>();
  const kept = new Map<string, readonly StoredTable[]>();
  const read = async (workspace: string): Promise<readonly StoredTable[]> => {
    const built = tablesOf(options.engine, model, storedNames(history));
    const compared = built.ok ? comparedTables(model, built.tables) : [];
    const database = await openDatabase({ ...options, max: connections });
    try {
      const tables = compared.map(({ table }) => table);
      const stored = await storedIn(database, tables, workspace);
      return compared.map(({ table, ...about }) => ({
        ...about,
        ...{ workspace, table: table.name, rows: [...(stored.get(table.name)?.values() ?? [])] },
      }));
    } finally {
      await database.close();
    }
  };
  return {
    ownerOf(kind, name) {
      const known = kind === "action" ? actions.catalog : kind === "collection" ? model.collections : [];
      return known.find((one) => one.name === name)?.owner;
    },
    asks(workspace) {
      asked.add(workspace);
    },
    async look(workspace) {
      asked.delete(workspace);
      return kept.get(workspace) ?? read(workspace);
    },
    async keep() {
      for (const workspace of asked) {
        kept.set(workspace, await read(workspace));
      }
    },
  };
}
