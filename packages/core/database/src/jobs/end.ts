// What a process says about a job that it has: it still runs, or its try is over (RFC 43 rules 28, 32 and 34). Each
// statement asks for the token of this try, so whoever comes too late writes nothing.
import type { Table } from "./send.ts";
import { type HeldJob, heldMs } from "./take.ts";

const isHeld = "workspace_id = ? AND id = ? AND state = 'running' AND token = ?";

/** Gives those that are no longer ours. */
export async function keepJobs({ send, words }: Table, jobs: readonly HeldJob[]): Promise<HeldJob[]> {
  if (jobs.length === 0) {
    return [];
  }
  const held = `(${jobs.map(() => `(${isHeld})`).join(" OR ")})`;
  const values = jobs.flatMap(({ workspaceId, id, token }) => [workspaceId, id, token]);
  const { count } = await send(`UPDATE sys_job ${words.byId} SET at = ${words.later} WHERE ${held}`, [
    heldMs,
    ...values,
  ]);
  if (count === jobs.length) {
    return [];
  }
  const { rows } = await send(`SELECT workspace_id, id, token FROM sys_job ${words.byId} WHERE ${held}`, values);
  // By the token too: this process can have lost a job and taken it again, and then only the older try is over.
  const ours = new Set(rows.map(({ workspace_id, id, token }) => `${workspace_id} ${id} ${token}`));
  return jobs.filter(({ workspaceId, id, token }) => !ours.has(`${workspaceId} ${id} ${token}`));
}

export type End =
  | { readonly state: "done" }
  | { readonly state: "failed"; readonly code: string }
  | { readonly state: "later"; readonly code: string; readonly afterMs: number };

/** Whether it was written. */
export async function endTry({ send, words }: Table, job: HeldJob, end: End): Promise<boolean> {
  const [at, times] = end.state === "later" ? [words.later, [end.afterMs]] : [words.now, []];
  const [code, codes] = end.state === "done" ? ["", []] : [", code = ?", [end.code]];
  const { count } = await send(
    `UPDATE sys_job ${words.byId} SET state = '${end.state}', token = NULL, lost = 0, at = ${at}${code} WHERE ${isHeld}`,
    [...times, ...codes, job.workspaceId, job.id, job.token],
  );
  return count === 1;
}
