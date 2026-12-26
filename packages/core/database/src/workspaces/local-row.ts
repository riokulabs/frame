// The row that each company has beside its records. It says whether somebody may write there.
import { type Database, poolOf } from "../connect/connect.ts";
import { inTransaction } from "../transaction/transaction.ts";

const add = {
  postgres:
    "INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES ($1, 'active', 1) ON CONFLICT (workspace_id) DO NOTHING",
  mariadb:
    "INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES (?, 'active', 1) ON DUPLICATE KEY UPDATE epoch = epoch",
};

/** `database` is that of the records. A row that is there stays as it is, so this may be repeated. */
export async function addLocalRow(database: Database, workspaceId: string): Promise<void> {
  const { engine } = database;
  await inTransaction(engine, poolOf(database), "transaction", (query, work) =>
    work(() => query(add[engine], [workspaceId])),
  );
}
