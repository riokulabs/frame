// What has become of the work at fixed times in each company, for whoever looks after the app (RFC 43 rule 97). It only reads, and
// never the input of a run or an error.
import { type Database, poolOf } from "../connect/connect.ts";
import { type Table, tableOf } from "../jobs/jobs.ts";
import { fromDriver, inTransaction } from "../transaction/transaction.ts";

/**
 * How the last run stands. `none`: there was none yet. `waits`: its code has not begun. `tries again`: it has failed once or more,
 * and another try comes. `started again`: somebody did that by hand. `unknown here`: no release that runs has this work.
 */
export type RunState =
  "none" | "waits" | "goes on" | "tries again" | "started again" | "unknown here" | "done" | "failed";

export interface ScheduleShown {
  readonly name: string;
  readonly workspaceId: string;
  readonly run: RunState;
  /** Of a run that has failed. */
  readonly code: string | null;
  /** The latest time that was due, whether a run stood for it or not. */
  readonly lastDue: string | null;
  /** When the code of the last run began. */
  readonly began: string | null;
  /** How many times were left out since that run was made. The last of them is `lastDue`. */
  readonly leftOut: number;
  /** Absent for work that the newest release does not have. */
  readonly next: string | null;
  /** Since when a run should have begun, if that is more than a minute ago. */
  readonly lateSince: string | null;
}
export interface SchedulesShown {
  /** What is late or has failed first, 100 at most. */
  readonly schedules: readonly ScheduleShown[];
  readonly notShown: number;
}

const mostShown = 100;
/** As the state of the app counts a job that is due. */
const lateMs = 60_000;

export async function schedulesIn(
  database: Database,
  only: { readonly name?: string | undefined; readonly workspaceId?: string | undefined } = {},
): Promise<SchedulesShown> {
  const { engine } = database;
  return inTransaction(engine, poolOf(database), "read", (query, work) => shown(tableOf(engine, query, work), only));
}

async function shown(
  { engine, send, words }: Table,
  { name, workspaceId }: Parameters<typeof schedulesIn>[1] & object,
): Promise<SchedulesShown> {
  const next = engine === "postgres" ? "s.next" : "s.`next`";
  // The time that no run stands for yet, or for which the run that waits should have begun.
  const since =
    `CASE WHEN w.state <> 'active' OR s.gone_at IS NOT NULL THEN NULL ` +
    `WHEN j.id IS NOT NULL AND j.state <> 'failed' AND s.began IS NULL AND s.due_first <= ${words.later} THEN s.due_first ` +
    `WHEN (j.id IS NULL OR j.state = 'failed') AND ${next} <= ${words.later} THEN ${next} END`;
  const from =
    "FROM sys_schedule s JOIN sys_workspace w ON w.workspace_id = s.workspace_id " +
    "LEFT JOIN sys_job j ON j.workspace_id = s.workspace_id AND j.id = s.run WHERE 1 = 1" +
    `${name === undefined ? "" : " AND s.name = ?"}${workspaceId === undefined ? "" : " AND s.workspace_id = ?"}`;
  const given = [name, workspaceId].filter((value) => value !== undefined);
  const { rows } = await send(
    `SELECT o.*, CASE WHEN o.late IS NOT NULL OR o.state = 'failed' THEN 0 ELSE 1 END AS place FROM (` +
      `SELECT s.workspace_id, s.name, s.run, s.began, s.latest, s.left_out, s.gone_at, ${next} AS next_time, ` +
      `j.state, j.code, j.try AS tries, ${since} AS late ${from}) o ` +
      `ORDER BY place, name, workspace_id LIMIT ${mostShown}`,
    [-lateMs, -lateMs, ...given],
  );
  const [all] = (await send(`SELECT COUNT(*) AS count ${from}`, given)).rows;
  const moment = (value: unknown) => (value === null ? null : String(fromDriver("datetime", value as string)));
  return {
    schedules: rows.map((row) => ({
      ...{ name: String(row["name"]), workspaceId: String(row["workspace_id"]), run: stateOf(row) },
      code: row["state"] === "failed" && row["code"] !== null ? String(row["code"]) : null,
      ...{ lastDue: moment(row["latest"]), began: moment(row["began"]), leftOut: Number(row["left_out"]) },
      next: row["gone_at"] === null ? moment(row["next_time"]) : null,
      lateSince: moment(row["late"]),
    })),
    notShown: Number(all?.["count"] ?? 0) - rows.length,
  };
}

/** Once its code has begun. Before that, it waits. */
const begun: Readonly<Record<string, RunState>> = {
  running: "goes on",
  waiting: "tries again",
  later: "tries again",
};
const always: Readonly<Record<string, RunState>> = {
  none: "done", // Its row goes with its end.
  failed: "failed",
  parked: "unknown here",
};

function stateOf(row: Readonly<Record<string, unknown>>): RunState {
  if (row["run"] === null) {
    return "none";
  }
  const state = String(row["state"] ?? "none");
  const known = always[state] ?? (row["began"] === null ? "waits" : begun[state]) ?? "waits";
  return known === "tries again" && Number(row["tries"]) === 0 ? "started again" : known;
}
