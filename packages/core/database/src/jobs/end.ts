// What a process says about a job that it has: it still runs, or its try is over (RFC 43 rules 28, 32, 34 and 57). Each
// statement asks for the token of this try, so whoever comes too late writes nothing.
import { mostLost, type TakenBack } from "./due.ts";
import { changeRows, type Table, type Words } from "./send.ts";
import { type HeldJob, heldMs } from "./take.ts";

const isHeld = "workspace_id = ? AND id = ? AND state = 'running' AND token = ?";

/**
 * Gives those that are no longer ours. One whose row is locked is just being saved by this process, and its end is part of
 * that. It is passed over: waiting for it would hold up all others, and after 3 seconds none of them would be kept.
 */
export async function keepJobs(table: Table, jobs: readonly HeldJob[]): Promise<HeldJob[]> {
  if (jobs.length === 0) {
    return [];
  }
  const { send, words } = table;
  const held = `(${jobs.map(() => `(${isHeld})`).join(" OR ")})`;
  const values = jobs.flatMap(({ workspaceId, id, token }) => [workspaceId, id, token]);
  const free = await send(
    `SELECT workspace_id, id FROM sys_job ${words.byId} WHERE ${held} FOR UPDATE SKIP LOCKED`,
    values,
  );
  const found = free.rows.map(({ workspace_id, id }) => ({ workspaceId: String(workspace_id), id: String(id) }));
  await changeRows(table, found, `at = ${words.later}`, [heldMs]);
  if (found.length === jobs.length) {
    return [];
  }
  // Without a lock, so one that is just being saved is still there.
  const { rows } = await send(`SELECT workspace_id, id, token FROM sys_job ${words.byId} WHERE ${held}`, values);
  // By the token too: this process can have lost a job and taken it again, and then only the older try is over.
  const ours = new Set(rows.map(({ workspace_id, id, token }) => `${workspace_id} ${id} ${token}`));
  return jobs.filter(({ workspaceId, id, token }) => !ours.has(`${workspaceId} ${id} ${token}`));
}

export type End =
  | { readonly state: "done" }
  /** Taking it had counted a try. This takes that back. */
  | { readonly state: "back"; readonly afterMs: number }
  /** For a release that knows its name. Taking it was no try. */
  | { readonly state: "parked" }
  | { readonly state: "failed"; readonly code: string; readonly reason: string | undefined }
  | { readonly state: "later"; readonly code: string; readonly afterMs: number };

/** Whether it was written. */
export async function endTry({ send, words }: Table, job: HeldJob, end: End): Promise<boolean> {
  const [statement, values] = statementFor(words, end);
  const { count } = await send(`${statement} WHERE ${isHeld}`, [...values, job.workspaceId, job.id, job.token]);
  return count === 1;
}

/**
 * Whether this very try has failed, for a process that did not hear the answer when it wrote so. The row keeps the token of the
 * try that failed last. If another process has had the job since, there is none, or another one.
 */
export async function isFailedTry({ send, words }: Table, { workspaceId, id, token }: HeldJob): Promise<boolean> {
  const { rows } = await send(
    `SELECT id FROM sys_job ${words.byId} WHERE workspace_id = ? AND id = ? AND state <> 'running' AND token = ?`,
    [workspaceId, id, token],
  );
  return rows.length === 1;
}

/** No database takes half a character, and PostgreSQL no zero. The end of a job is not to fail by its text. */
const storable = (text: string) => text.toWellFormed().replaceAll("\0", "");

function statementFor(words: Words, end: End): readonly [text: string, values: readonly (string | number)[]] {
  const update = `UPDATE sys_job ${words.byId} SET`;
  const change = `${update} token = NULL`;
  switch (end.state) {
    case "done":
      return ["DELETE FROM sys_job", []]; // The table holds only open work.
    case "back":
      return end.afterMs === 0
        ? [`${change}, state = 'waiting', try = try - 1, at = ${words.now}`, []]
        : [`${change}, state = 'later', try = try - 1, at = ${words.later}`, [end.afterMs]];
    case "parked":
      return [`${change}, state = 'parked', try = try - 1, at = ${words.now}`, []];
    case "later":
      return [`${update} state = 'later', lost = 0, at = ${words.later}, code = ?`, [end.afterMs, end.code]];
    case "failed":
      return [
        `${update} state = 'failed', lost = 0, at = ${words.now}, code = ?, reason = ${end.reason === undefined ? "NULL" : "?"}`,
        [end.code, ...(end.reason === undefined ? [] : [storable(end.reason)])],
      ];
  }
}

/** `lost` comes last: MariaDB reads the new value of each column that stands before. */
export async function loseJob(table: Table, job: HeldJob): Promise<TakenBack["state"] | undefined> {
  const { send, words } = table;
  const isLast = `lost + 1 >= ${mostLost}`;
  const { count } = await send(
    `UPDATE sys_job ${words.byId} SET token = NULL, at = ${words.now}, ` +
      `state = CASE WHEN ${isLast} THEN 'failed' ELSE 'waiting' END, ` +
      `code = CASE WHEN ${isLast} THEN 'job.worker_lost' ELSE code END, ` +
      `try = CASE WHEN ${isLast} THEN try ELSE try - 1 END, lost = lost + 1 WHERE ${isHeld}`,
    [job.workspaceId, job.id, job.token],
  );
  if (count === 0) {
    return undefined;
  }
  const { rows } = await send(`SELECT state FROM sys_job ${words.byId} WHERE workspace_id = ? AND id = ?`, [
    job.workspaceId,
    job.id,
  ]);
  return rows[0]?.state === "failed" ? "failed" : "waiting";
}
