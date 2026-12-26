// Failed jobs go after 30 days (RFC 43 rules 41 and 42). Those that came to their end are gone already.
import type { Table } from "./send.ts";

/** So many go in one transaction. */
const mostRemoved = 1_000;
const keptMs = 30 * 86_400_000;

/** `at` says since when a job has failed. What another process has locked is passed over. Gives how many are gone. */
export async function removeFailed({ engine, send, words }: Table): Promise<number> {
  const { rows } = await send(
    `SELECT workspace_id, id FROM sys_job ${words.byTime} WHERE state = 'failed' AND at <= ${words.later} ` +
      `ORDER BY at LIMIT ${mostRemoved} FOR UPDATE SKIP LOCKED`,
    [-keptMs],
  );
  if (rows.length === 0) {
    return 0;
  }
  const these = rows.map(() => "(workspace_id = ? AND id = ?)").join(" OR ");
  // Only a DELETE that names its table twice can name its index on MariaDB.
  const from = engine === "postgres" ? "FROM sys_job" : `sys_job FROM sys_job ${words.byId}`;
  const { count } = await send(
    `DELETE ${from} WHERE ${these}`,
    rows.flatMap(({ workspace_id, id }) => [String(workspace_id), String(id)]),
  );
  return count;
}
