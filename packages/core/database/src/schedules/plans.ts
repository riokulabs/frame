// Which release decides when work at fixed times is due (RFC 43 rules 85 to 87). With two releases beside each other, only the
// newer one writes, so no time has two runs and none is made up for.
import type { Table } from "../jobs/jobs.ts";
import {
  lockedRows,
  momentText,
  nowOf,
  type PlannedSchedule,
  type ScheduleRow,
  type ScheduleTimes,
  writeRows,
} from "./table.ts";

export interface Plan {
  /** A hash over the release and all its schedules. */
  readonly id: string;
  readonly schedules: readonly PlannedSchedule[];
}

/** Stands in the row before any plan has decided, so there is always a row to lock. */
const nobody = "";
/** In seconds. A process that said nothing for so long is silent. */
const silentAfter = 60;

interface Deciding {
  readonly plan: string;
  /** Every company has the rows of this plan. */
  readonly isDone: boolean;
}

/** Until the transaction ends, no other plan can take over. Everything that writes a schedule begins with this. */
async function lockedToRead(table: Table): Promise<Deciding | undefined> {
  return deciding(table, table.engine === "postgres" ? "FOR SHARE" : "LOCK IN SHARE MODE");
}

/** Whether this plan decides, and goes on deciding until the transaction ends. */
export async function stillDecides(table: Table, plan: string): Promise<boolean> {
  return (await lockedToRead(table))?.plan === plan;
}

async function deciding({ send }: Table, lock: string): Promise<Deciding | undefined> {
  const { rows } = await send(`SELECT plan, is_done FROM sys_plan_now WHERE one = 1 ${lock}`, []);
  const [row] = rows;
  return row && { plan: String(row["plan"]), isDone: Boolean(row["is_done"]) };
}

/** Makes the row if there is none yet, and then waits for everybody who has it. */
async function lockedToWrite(table: Table): Promise<Deciding> {
  if (table.engine === "postgres") {
    // Whoever locks a row to read it passes those who wait to write it, so many of them could keep a new plan out for ever.
    // For the table they stand in one line.
    await table.send("LOCK TABLE sys_plan_now IN EXCLUSIVE MODE", []);
  }
  const found = await deciding(table, "FOR UPDATE");
  if (found !== undefined) {
    return found;
  }
  const kept = table.engine === "postgres" ? "ON CONFLICT (one) DO NOTHING" : "ON DUPLICATE KEY UPDATE one = one";
  await table.send(`INSERT INTO sys_plan_now (one, plan, is_done) VALUES (1, '${nobody}', TRUE) ${kept}`, []);
  return (await deciding(table, "FOR UPDATE")) ?? { plan: nobody, isDone: true };
}

/**
 * Compares this plan with the one that decides, and takes over if it is newer, or if nobody of a newer one is left.
 * `steadyMs`: for how long this process gave its signs of life without a gap. After an outage of the database everybody is
 * silent, so only whoever was there all the time may say that another one is gone.
 */
export async function decide(table: Table, plan: Plan, steadyMs: number): Promise<"done" | "not done" | "another"> {
  // Nearly always it decides already. Nothing is written then, so nobody has to wait.
  const before = await deciding(table, "");
  // Whatever is written needs the lock first: what was read without it can have changed until it is there.
  const now = before?.plan === plan.id ? before : await lockedToWrite(table);
  if (now.plan === plan.id) {
    return now.isDone ? "done" : "not done";
  }
  await noteSeen(table, plan);
  if (now.plan !== nobody && !(await isNewest(table, plan.id, now.plan, steadyMs))) {
    return "another";
  }
  await table.send("UPDATE sys_plan_now SET plan = ?, is_done = FALSE WHERE one = 1", [plan.id]);
  return "not done";
}

/** The time when it was seen first never changes, so the same two plans always have the same order. */
async function noteSeen(table: Table, { id, schedules }: Plan): Promise<void> {
  const { engine, send } = table;
  // Nobody else is here, because the lock comes first. And the account of the app may change no row of this table.
  if ((await send("SELECT plan FROM sys_plan WHERE plan = ?", [id])).rows.length === 0) {
    const first = momentText(engine, await nowOf(table));
    const list = JSON.stringify(schedules.map(({ name, says }) => ({ name, says })));
    await send(`INSERT INTO sys_plan (plan, ${firstOf(table)}, list) VALUES (?, ?, ?)`, [id, first, list]);
  }
}
const firstOf = ({ engine }: Table) => (engine === "postgres" ? '"first"' : "`first`");

/** Two that were seen in the same millisecond have the order of their IDs. */
async function isNewest(table: Table, own: string, current: string, steadyMs: number): Promise<boolean> {
  const { send, words } = table;
  const first = firstOf(table);
  const isNewer = `(p.${first} > o.${first} OR (p.${first} = o.${first} AND p.plan > o.plan))`;
  const ofBoth = await send(
    `SELECT p.plan FROM sys_plan p JOIN sys_plan o ON o.plan = ? WHERE p.plan = ? AND ${isNewer}`,
    [own, current],
  );
  if (ofBoth.rows.length === 0) {
    return true;
  }
  const mayBeGone = steadyMs >= silentAfter * 1_000;
  const { rows } = await send(
    `SELECT s.id FROM sys_process s JOIN sys_plan p ON p.plan = s.plan JOIN sys_plan o ON o.plan = ? WHERE ${isNewer}` +
      `${mayBeGone ? ` AND s.seen_at > ${words.later}` : ""} LIMIT 1`,
    [own, ...(mayBeGone ? [-silentAfter * 1_000] : [])],
  );
  return rows.length === 0;
}

const mostWorkspaces = 1_000;

/**
 * Brings the rows of the next companies to this plan. Gives the last of them, for the next call, or "end" behind the last one.
 * `undefined`: another plan decides now, so nothing was written.
 */
export async function fillRows(
  table: Table,
  { id, schedules }: Plan,
  times: ScheduleTimes,
  after: string,
): Promise<string | undefined> {
  if (!(await stillDecides(table, id))) {
    return undefined;
  }
  const { rows } = await table.send(
    `SELECT workspace_id FROM sys_workspace WHERE workspace_id > ? ORDER BY workspace_id LIMIT ${mostWorkspaces}`,
    [after],
  );
  const ids = rows.map((row) => String(row["workspace_id"]));
  const last = ids.at(-1);
  if (last === undefined) {
    return "end";
  }
  const there = await lockedRows(
    table,
    "workspace_id > ? AND workspace_id <= ? ORDER BY workspace_id, name FOR UPDATE",
    [after, last],
  );
  const now = await nowOf(table);
  const says = new Map(schedules.map((one) => [one.name, one.says]));
  const changed = there.flatMap((row) => changedRow(row, says.get(row.name), times, now));
  await writeRows(table, changed, "whole");
  const known = new Set(there.map(({ workspaceId, name }) => `${workspaceId} ${name}`));
  const missing = ids.flatMap((workspaceId) =>
    newRows(workspaceId, schedules, times, now).filter(({ name }) => !known.has(`${workspaceId} ${name}`)),
  );
  await writeRows(table, missing, "missing");
  return ids.length < mostWorkspaces ? "end" : last;
}

/** The row as the plan has it, or nothing if it is right already. What has passed is not made up for. */
function changedRow(
  row: ScheduleRow,
  says: string | undefined,
  times: ScheduleTimes,
  now: number,
): readonly ScheduleRow[] {
  if (says === undefined) {
    return row.goneAt === undefined ? [{ ...row, goneAt: now }] : [];
  }
  if (row.says !== says) {
    // With other words, no date has two runs.
    return [{ ...row, says, next: times.firstAfter(says, now, row.latest), goneAt: undefined }];
  }
  if (row.goneAt === undefined) {
    return [];
  }
  // The one that it had knew already on which dates there was a run.
  return [{ ...row, next: Math.max(times.firstAfter(says, now), row.next), goneAt: undefined }];
}

const newRows = (
  workspaceId: string,
  schedules: readonly PlannedSchedule[],
  times: ScheduleTimes,
  now: number,
): ScheduleRow[] =>
  schedules.map(({ name, says }) => ({
    ...{ workspaceId, name, says },
    ...{ next: times.firstAfter(says, now), leftOut: 0 },
  }));

/** Every company has the rows of this plan now. `false`: another one decides. */
export async function noteFilled(table: Table, plan: string): Promise<boolean> {
  const { count } = await table.send("UPDATE sys_plan_now SET is_done = TRUE WHERE one = 1 AND plan = ?", [plan]);
  return count > 0;
}

/**
 * For a new company, in the transaction that makes it, by the list of the plan that decides. The code that makes it can be of
 * another release. If none has decided yet, the first one adds the rows: it waits here until this company is there.
 */
export async function addRowsOf(table: Table, workspaceId: string, times: ScheduleTimes): Promise<void> {
  const { plan } = (await lockedToRead(table)) ?? (await lockedToWrite(table));
  await writeRows(table, newRows(workspaceId, await listOf(table, plan), times, await nowOf(table)), "missing");
}

async function listOf(table: Table, plan: string): Promise<readonly PlannedSchedule[]> {
  const { rows } = await table.send("SELECT list FROM sys_plan WHERE plan = ?", [plan]);
  const list = rows[0]?.["list"];
  return (typeof list === "string" ? JSON.parse(list) : (list ?? [])) as readonly PlannedSchedule[];
}

/** What the plan that decides has at fixed times. */
export async function namesNow(table: Table): Promise<string[]> {
  const now = await deciding(table, "");
  return now === undefined ? [] : (await listOf(table, now.plan)).map(({ name }) => name);
}
