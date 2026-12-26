// The row that each company has beside its records. It says whether somebody may write there.
import { type Database, poolOf } from "../connect/connect.ts";
import { tableOf } from "../jobs/jobs.ts";
import { addRowsOf, type ScheduleTimes } from "../schedules/schedules.ts";
import { inTransaction } from "../transaction/transaction.ts";

const add = {
  postgres:
    "INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES ($1, 'active', 1) ON CONFLICT (workspace_id) DO NOTHING",
  mariadb:
    "INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES (?, 'active', 1) ON DUPLICATE KEY UPDATE epoch = epoch",
};

/**
 * `database` is that of the records. A row that is there stays as it is, so this may be repeated. The company has its work at
 * fixed times from the same moment on, whose text `times` reads. `now` is only for the test of an app.
 */
export async function addLocalRow(
  database: Database,
  workspaceId: string,
  times: ScheduleTimes,
  now?: () => Date,
): Promise<void> {
  const { engine } = database;
  await inTransaction(engine, poolOf(database), "transaction", async (query, work) => {
    await work(() => query(add[engine], [workspaceId]));
    await addRowsOf(tableOf(engine, query, work, now), workspaceId, times);
  });
}
