// Makes the runs of work at fixed times, in one transaction with their rows, by the clock of the database (RFC 43 rules 88 to 91
// and 94). It looks in all companies, and gives and changes nothing but the schedule and its own run.
import { randomBytes, randomUUIDv7 } from "node:crypto";
import { changeRows, type Table } from "../jobs/jobs.ts";
import { type Plan, stillDecides } from "./plans.ts";
import { lockedRows, momentIn, momentText, nowOf, type ScheduleRow, type ScheduleTimes, writeRows } from "./table.ts";

export interface Runs {
  readonly plan: Plan;
  readonly times: ScheduleTimes;
  /** With whose rights each schedule runs, by its name. */
  readonly roles: ReadonlyMap<string, string>;
  /** Only a test has its own. */
  readonly newId?: (workspaceId: string) => string;
}
/** For which times a run stands. The same in each try. */
export interface Due {
  readonly first: string;
  readonly last: string;
}

/** The input of a run says it. Nothing for any other input: a job from before can have the name of work at fixed times. */
export function dueIn(input: unknown): Due | undefined {
  const { first, last } = (input ?? {}) as { readonly first?: unknown; readonly last?: unknown };
  return typeof first === "string" && typeof last === "string" && Date.parse(first) <= Date.parse(last)
    ? { first, last }
    : undefined;
}

const mostAtOnce = 500;
/** So many times are counted at once: an app that was off for long has missed many. */
const mostTimes = 1_000;

/** How many new runs were made, and whether there may be more that is due. Another plan decides: nothing. */
export interface MadeRuns {
  readonly made: number;
  readonly isMore: boolean;
}

/** What another process has locked is passed over, so two never make the same run. */
export async function makeRuns(table: Table, runs: Runs): Promise<MadeRuns> {
  const { schedules, id } = runs.plan;
  if (schedules.length === 0 || !(await stillDecides(table, id))) {
    return { made: 0, isMore: false };
  }
  const { engine, words } = table;
  const next = engine === "postgres" ? "next" : "`next`";
  const known = schedules.map(() => "(name = ? AND says = ?)").join(" OR ");
  const due = await lockedRows(
    table,
    `(${known}) AND ${next} <= ${words.now} AND gone_at IS NULL AND EXISTS (SELECT 1 FROM sys_workspace w ` +
      `WHERE w.workspace_id = sys_schedule.workspace_id AND w.state = 'active') LIMIT ${mostAtOnce} FOR UPDATE SKIP LOCKED`,
    schedules.flatMap(({ name, says }) => [name, says]),
  );
  if (due.length === 0) {
    return { made: 0, isMore: false };
  }
  const now = await nowOf(table);
  const { fresh, waiting, others } = sorted(due, runs, await runsOf(table, due), now);
  await writeRows(table, [...fresh, ...waiting, ...others], "whole");
  await addRuns(table, fresh, runs.roles, now);
  for (const [input, rows] of Map.groupBy(waiting, (row) => JSON.stringify(dueOf(row)))) {
    const jobs = rows.map(({ workspaceId, run = "" }) => ({ workspaceId, id: run }));
    await changeRows(table, jobs, "input = ?", [input]);
  }
  const handled = fresh.length + waiting.length + others.length;
  return { made: fresh.length, isMore: due.length === mostAtOnce && handled > 0 };
}

/** What becomes of each: a new run, a run that has not begun and now stands for more, or times that are left out. */
function sorted(due: readonly ScheduleRow[], { times, newId }: Runs, lastRun: LastRun, now: number) {
  const passed = countPassed(times, now);
  const [fresh, waiting, others]: [ScheduleRow[], ScheduleRow[], ScheduleRow[]] = [[], [], []];
  for (const row of due) {
    const run = lastRun(row);
    const { first, last, count, next } = passed(row);
    const moved = { ...row, latest: last, next };
    if (typeof run === "object") {
      const id = newId?.(row.workspaceId) ?? randomUUIDv7();
      fresh.push({
        ...moved,
        run: id,
        dueFirst: first,
        dueLast: last,
        began: undefined,
        leftOut: 0,
        ...failureOf(row, run),
      });
    } else if (run === "going on" && row.began === undefined) {
      waiting.push({ ...moved, dueLast: last });
    } else if (run === "going on") {
      others.push({ ...moved, leftOut: row.leftOut + count });
    }
  }
  return { fresh, waiting, others };
}

/** A run that is over: it has failed, or it is done or was never there. */
export type Over = { readonly failedAt: number; readonly code: string } | { readonly failedAt?: undefined };
type LastRun = (row: ScheduleRow) => Over | "going on" | "busy";

/** What a schedule keeps of the run that is over, when a new one takes its place. The first failure in a row says since when. */
export const failureOf = (row: ScheduleRow, run: Over): Pick<ScheduleRow, "failedSince" | "failedCode"> =>
  run.failedAt === undefined
    ? { failedSince: undefined, failedCode: undefined }
    : { failedSince: row.failedSince ?? run.failedAt, failedCode: run.code };

/**
 * A run is over when its row is gone or has failed. `busy`: somebody has the row of the job at this moment, perhaps to end it.
 * Its schedule is looked at again a second later, so that nobody waits here and no time is lost.
 */
async function runsOf({ engine, send, words }: Table, due: readonly ScheduleRow[]): Promise<LastRun> {
  const last = due.flatMap(({ workspaceId, run }) => (run === undefined ? [] : [[workspaceId, run] as const]));
  if (last.length === 0) {
    return () => ({});
  }
  const these = last.map(() => "(workspace_id = ? AND id = ?)").join(" OR ");
  const look = async (lock: string) => {
    const { rows } = await send(
      `SELECT workspace_id, id, state, code, ${momentIn(engine, "at")} AS since FROM sys_job ${words.byId} WHERE ${these}${lock}`,
      last.flat(),
    );
    return new Map(rows.map((row) => [`${row["workspace_id"]} ${row["id"]}`, row]));
  };
  const locked = await look(" FOR UPDATE SKIP LOCKED");
  // After the first look: one that has ended in between is gone here, and so it is over.
  const there = await look("");
  return ({ workspaceId, run }) => {
    const own = `${workspaceId} ${run}`;
    const job = locked.get(own);
    if (job === undefined) {
      return there.has(own) ? "busy" : {};
    }
    return job["state"] === "failed" ? { failedAt: Number(job["since"]), code: String(job["code"]) } : "going on";
  };
}

interface Passed {
  readonly first: number;
  readonly last: number;
  readonly count: number;
  readonly next: number;
}

/** Many companies have the same schedule and the same next time, so each is counted once. */
function countPassed(times: ScheduleTimes, now: number): (row: ScheduleRow) => Passed {
  const known = new Map<string, Passed>();
  return ({ says, next: first }) => {
    const key = `${first} ${says}`;
    const found = known.get(key) ?? passedSince(times, says, first, now);
    known.set(key, found);
    return found;
  };
}

function passedSince(times: ScheduleTimes, says: string, first: number, now: number): Passed {
  let [last, count] = [first, 1];
  for (;;) {
    const following = times.after(says, last, mostTimes);
    const next = following.find((moment) => moment > now);
    const passed = following.filter((moment) => moment <= now);
    last = passed.at(-1) ?? last;
    count += passed.length;
    if (next !== undefined) {
      return { first, last, count, next };
    }
  }
}

const dueOf = ({ dueFirst = 0, dueLast = 0 }: ScheduleRow): Due => ({
  first: new Date(dueFirst).toISOString(),
  last: new Date(dueLast).toISOString(),
});

/** Each is a beginning of its own, so it has a new number of a request, and nobody but its role stands behind it. */
async function addRuns(
  { engine, send }: Table,
  rows: readonly ScheduleRow[],
  roles: ReadonlyMap<string, string>,
  now: number,
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  const at = momentText(engine, now);
  const values = rows.flatMap((row) => {
    const role = roles.get(row.name);
    if (role === undefined) {
      throw new TypeError(`The schedule ${row.name} has no role.`);
    }
    const asker = JSON.stringify({ kind: "system", role });
    const request = randomBytes(16).toString("hex");
    return [row.workspaceId, row.run ?? "", row.name, at, at, JSON.stringify(dueOf(row)), asker, request];
  });
  const places = rows.map(() => "(?, ?, ?, 'waiting', ?, ?, ?, ?, ?, 0, 0, 1)").join(", ");
  await send(
    `INSERT INTO sys_job (workspace_id, id, name, state, at, first_due, input, asker, request, try, lost, form) VALUES ${places}`,
    values,
  );
}

/**
 * Right before the code of a run: from now on nothing changes for which times it stands. `undefined`: this is not the last run
 * of its schedule any more, so what stands in its own row counts.
 */
export async function beginRun(
  table: Table,
  { workspaceId, name, id }: { readonly workspaceId: string; readonly name: string; readonly id: string },
): Promise<Due | undefined> {
  // The same row that `makeRuns` locks, so a time is either in here or left out.
  const [row] = await lockedRows(table, "workspace_id = ? AND name = ? FOR UPDATE", [workspaceId, name]);
  if (row?.run !== id) {
    return undefined;
  }
  if (row.began === undefined) {
    await writeRows(table, [{ ...row, began: await nowOf(table) }], "whole");
  }
  return dueOf(row);
}
