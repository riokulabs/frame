// What goes after 30 days (RFC 43 rules 41 and 42): failed jobs, and how many jobs followed from a request. Jobs that came to
// their end are gone already.
import type { Table } from "./send.ts";

/** So many go in one transaction. */
const mostRemoved = 1_000;
const keptMs = 30 * 86_400_000;

/**
 * As long as it is the last run of work at fixed times, somebody has to be able to see that it has failed. That holds for work that
 * the app no longer has, too: the row of its schedule goes first.
 */
const isNoLastRun =
  "NOT EXISTS (SELECT 1 FROM sys_schedule s WHERE s.workspace_id = sys_job.workspace_id AND s.name = sys_job.name " +
  "AND s.run = sys_job.id)";

/** `at` says since when a job has failed. */
export const removeFailed = (table: Table) =>
  removeOld(table, {
    ...{ name: "sys_job", key: "id", byTime: table.words.byTime },
    where: `state = 'failed' AND ${isNoLastRun} AND `,
  });

/** `at` says when a job of the request started others for the last time. */
export const removeCounts = (table: Table) =>
  removeOld(table, { name: "sys_job_count", key: "request", byTime: table.words.countsByTime, where: "" });

/** A schedule that the release which decides does not have any more. One that came back has no such time. */
export const removeSchedules = (table: Table) =>
  removeOld(table, { name: "sys_schedule", key: "name", at: "gone_at", byTime: table.words.schedulesByEnd, where: "" });

interface Old {
  readonly name: string;
  /** Beside the workspace. */
  readonly key: string;
  readonly byTime: string;
  readonly where: string;
  /** The column with the time from which the 30 days count. */
  readonly at?: string;
}

/** What another process has locked is passed over. Gives how many are gone. */
async function removeOld(
  { engine, send, words }: Table,
  { name, key, byTime, where, at = "at" }: Old,
): Promise<number> {
  const { rows } = await send(
    `SELECT workspace_id, ${key} FROM ${name} ${byTime} WHERE ${where}${at} <= ${words.later} ` +
      `ORDER BY ${at} LIMIT ${mostRemoved} FOR UPDATE SKIP LOCKED`,
    [-keptMs],
  );
  if (rows.length === 0) {
    return 0;
  }
  const these = rows.map(() => `(workspace_id = ? AND ${key} = ?)`).join(" OR ");
  // Only a DELETE that names its table twice can name its index on MariaDB.
  const from = engine === "postgres" ? `FROM ${name}` : `${name} FROM ${name} ${words.byId}`;
  const { count } = await send(
    `DELETE ${from} WHERE ${these}`,
    rows.flatMap((row) => [String(row.workspace_id), String(row[key])]),
  );
  return count;
}
