// Starting a failed run of work at fixed times again (RFC 43 rule 99): only if no other run of it goes on, and then it is the last
// one again. The row of the schedule is always locked first, as when runs are made, so the two never wait for each other.

import type { Table } from "../jobs/jobs.ts";
import { fromDriver } from "../transaction/transaction.ts";
import { dueIn, failureOf, type Over } from "./due.ts";
import { lockedRows, momentIn, nowOf, type ScheduleRow, writeRows } from "./table.ts";

export interface FailedRun {
  readonly workspaceId: string;
  readonly id: string;
  readonly name: string;
}
interface Moments {
  readonly dueFirst: number;
  readonly dueLast: number;
}
type Found = FailedRun & { readonly due: Moments | undefined };

/** `plain`: it is no run of a schedule. `other`: another run goes on, so nothing was changed. */
export type RunAgain = "started" | "other" | "plain";

/** For which times it stands, or nothing for a job that somebody gave an input. */
function momentsIn(input: unknown): Moments | undefined {
  const due = dueIn(fromDriver("json", input as string));
  return due && { dueFirst: Date.parse(due.first), dueLast: Date.parse(due.last) };
}

/** `start` makes the job as new, and says whether it was still a failed one. */
type Start = (job: FailedRun) => Promise<boolean>;

export async function runAgain(table: Table, run: FailedRun, start: Start): Promise<RunAgain> {
  const [row] = await lockedRows(table, "workspace_id = ? AND name = ? FOR UPDATE", [run.workspaceId, run.name]);
  const { rows } = await table.send(`SELECT input FROM sys_job ${table.words.byId} WHERE workspace_id = ? AND id = ?`, [
    run.workspaceId,
    run.id,
  ]);
  const due = momentsIn(rows[0]?.["input"] ?? null);
  if (row === undefined || due === undefined) {
    return "plain";
  }
  return startOne(table, row, { ...run, due }, start);
}

async function startOne(table: Table, row: ScheduleRow, run: FailedRun & { readonly due: Moments }, start: Start) {
  // Before the start: that takes the code and the time of the failure away.
  const last = row.run === undefined ? {} : await lastRun(table, row.workspaceId, row.run);
  if (last === "going on" && row.run !== run.id) {
    return "other";
  }
  if (await start(run)) {
    // As one that has begun: it stands for no time that comes after it.
    const again = { ...row, run: run.id, ...run.due, began: await nowOf(table), leftOut: 0 };
    await writeRows(table, [{ ...again, ...(last !== "going on" && failureOf(row, last)) }], "whole");
  }
  return "started";
}

async function lastRun({ engine, send, words }: Table, workspaceId: string, id: string): Promise<Over | "going on"> {
  const { rows } = await send(
    `SELECT state, code, ${momentIn(engine, "at")} AS since FROM sys_job ${words.byId} WHERE workspace_id = ? AND id = ?`,
    [workspaceId, id],
  );
  const [job] = rows;
  if (job === undefined) {
    return {};
  }
  return job["state"] === "failed" ? { failedAt: Number(job["since"]), code: String(job["code"]) } : "going on";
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
        due: momentsIn(job["input"]),
      }),
    ),
    ({ workspaceId }) => workspaceId,
  );
  let [started, others] = [0, 0];
  for (const row of rows) {
    const some = await startIn(table, row, found.get(row.workspaceId) ?? [], start);
    started += some.started;
    others += some.others;
  }
  return { started, others, last };
}

/**
 * In one company. A plain job can have the name of work that was at fixed times before, and each of them starts. Of the runs, only
 * the one for the latest times does.
 */
async function startIn(table: Table, row: ScheduleRow, jobs: readonly Found[], start: Start) {
  let started = 0;
  for (const { due, ...job } of jobs) {
    started += due === undefined && (await start(job)) ? 1 : 0;
  }
  const [latest] = jobs
    .flatMap(({ due, ...run }) => (due === undefined ? [] : [{ ...run, due }]))
    .toSorted((one, other) => other.due.dueLast - one.due.dueLast);
  const answer = latest && (await startOne(table, row, latest, start));
  return { started: started + (answer === "started" ? 1 : 0), others: answer === "other" ? 1 : 0 };
}

/** Whether this is the name of work at fixed times, now or until lately. */
export async function isScheduled({ send }: Table, name: string): Promise<boolean> {
  return (await send("SELECT name FROM sys_schedule WHERE name = ? LIMIT 1", [name])).rows.length > 0;
}
