// Starting a failed run of work at fixed times again (RFC 43 rule 99): only if no other run of it goes on, and then it is the last
// one again. The row of the schedule is always locked first, as when runs are made, so the two never wait for each other.

import type { Table } from "../jobs/jobs.ts";
import { fromDriver } from "../transaction/transaction.ts";
import { lockedRows, nowOf, type ScheduleRow, writeRows } from "./table.ts";

export interface FailedRun {
  readonly workspaceId: string;
  readonly id: string;
  readonly name: string;
}
interface Due {
  readonly dueFirst: number;
  readonly dueLast: number;
}
type Found = FailedRun & { readonly due: Due | undefined };

/** `plain`: it is no run of a schedule. `other`: another run goes on, so nothing was changed. */
export type RunAgain = "started" | "other" | "plain";

/** For which times it stands, or nothing for a job that somebody gave an input. */
function dueIn(input: unknown): Due | undefined {
  const { first, last } = (fromDriver("json", input as string) ?? {}) as { first?: unknown; last?: unknown };
  const [dueFirst, dueLast] = [first, last].map((one) => (typeof one === "string" ? Date.parse(one) : Number.NaN));
  return dueFirst !== undefined && dueLast !== undefined && dueFirst <= dueLast ? { dueFirst, dueLast } : undefined;
}

/** `start` makes the job as new, and says whether it was still a failed one. */
type Start = (job: FailedRun) => Promise<boolean>;

export async function runAgain(table: Table, run: FailedRun, start: Start): Promise<RunAgain> {
  const [row] = await lockedRows(table, "workspace_id = ? AND name = ? FOR UPDATE", [run.workspaceId, run.name]);
  const { rows } = await table.send(`SELECT input FROM sys_job ${table.words.byId} WHERE workspace_id = ? AND id = ?`, [
    run.workspaceId,
    run.id,
  ]);
  const due = dueIn(rows[0]?.["input"] ?? null);
  if (row === undefined || due === undefined) {
    return "plain";
  }
  return startOne(table, row, { ...run, due }, start);
}

async function startOne(table: Table, row: ScheduleRow, run: FailedRun & { readonly due: Due }, start: Start) {
  if (row.run !== undefined && row.run !== run.id && (await goesOn(table, row.workspaceId, row.run))) {
    return "other";
  }
  if (await start(run)) {
    // As one that has begun: it stands for no time that comes after it.
    await writeRows(table, [{ ...row, run: run.id, ...run.due, began: await nowOf(table), leftOut: 0 }], "whole");
  }
  return "started";
}

async function goesOn({ send, words }: Table, workspaceId: string, id: string): Promise<boolean> {
  const { rows } = await send(`SELECT state FROM sys_job ${words.byId} WHERE workspace_id = ? AND id = ?`, [
    workspaceId,
    id,
  ]);
  return rows.some(({ state }) => state !== "failed");
}

const mostCompanies = 100;

/** Of the next companies that have this work. Without `last`, there are no more. */
export interface NamedAgain {
  readonly started: number;
  /** So many companies have another run that goes on. */
  readonly others: number;
  readonly last?: string;
}

/** In each company the run for the latest times, and none that is older. `sinceMs`: only those that had failed by then. */
export async function runNamedAgain(
  table: Table,
  { name, sinceMs, after }: { readonly name: string; readonly sinceMs: number; readonly after: string },
  start: Start,
): Promise<NamedAgain> {
  const rows = await lockedRows(
    table,
    `name = ? AND workspace_id > ? ORDER BY workspace_id LIMIT ${mostCompanies} FOR UPDATE`,
    [name, after],
  );
  const last = rows.at(-1)?.workspaceId;
  if (last === undefined) {
    return { started: 0, others: 0 };
  }
  const { send, words } = table;
  const { rows: failed } = await send(
    `SELECT workspace_id, id, input FROM sys_job ${words.byWorkspace} WHERE state = 'failed' ` +
      `AND workspace_id IN (${rows.map(() => "?").join(", ")}) AND at <= ${words.later} AND name = ?`,
    [...rows.map(({ workspaceId }) => workspaceId), -sinceMs, name],
  );
  const found = Map.groupBy(
    failed.map(
      (job): Found => ({
        ...{ workspaceId: String(job["workspace_id"]), id: String(job["id"]), name },
        due: dueIn(job["input"]),
      }),
    ),
    ({ workspaceId }) => workspaceId,
  );
  let [started, others] = [0, 0];
  for (const row of rows) {
    const [latest] = (found.get(row.workspaceId) ?? [])
      .flatMap(({ due, ...run }) => (due === undefined ? [] : [{ ...run, due }]))
      .toSorted((one, other) => other.due.dueLast - one.due.dueLast);
    if (latest !== undefined) {
      const answer = await startOne(table, row, latest, start);
      started += answer === "started" ? 1 : 0;
      others += answer === "other" ? 1 : 0;
    }
  }
  return { started, others, last };
}

/** Whether this is the name of work at fixed times, now or until lately. */
export async function isScheduled({ send }: Table, name: string): Promise<boolean> {
  return (await send("SELECT name FROM sys_schedule WHERE name = ? LIMIT 1", [name])).rows.length > 0;
}
