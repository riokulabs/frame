// Takes what is older than the app keeps it out of the history: each night the oldest month, first the values, then the entries,
// then the commits. And the rows that keep the IDs of deleted records, once nothing of their history is left (RFC 63).
import { setTimeout as sleep } from "node:timers/promises";
import { type Database, type Engine, poolOf } from "../connect/connect.ts";
import type { Table } from "../jobs/jobs.ts";
import { splitTables } from "../tables/tables.ts";
import { inTransaction, isConflict } from "../transaction/transaction.ts";
import { emptyingMonth, isTooSoon } from "./empty-month.ts";
import { type HistoryMonth, oldMonths } from "./months-there.ts";
import { beginNight, type OldRow, type OldRowSource, pagesOf, places } from "./old-rows.ts";

/** In whole days. */
export interface KeptDays {
  readonly entries: number;
  /** Never more than for the entries. */
  readonly values: number;
}
export interface OldMonthsLeft {
  /** Those that wait for the next nights, because one goes at a time. */
  readonly waiting: readonly HistoryMonth[];
}

const inOrder: readonly { readonly table: string; readonly keeps: keyof KeptDays }[] = [
  { table: "sys_change_values", keeps: "values" },
  { table: "sys_change_large", keeps: "values" },
  { table: "sys_change", keeps: "entries" },
  { table: "sys_commit", keeps: "entries" },
];
/** Those with a row for a record. A commit names none. */
const ofRecords = ["sys_change", "sys_change_values", "sys_change_large"];
const deleted: OldRowSource = { table: "sys_record", id: "id", time: "ended_at" };
const mostRows = 1_000;
/** For a table that has been full for a month, throwing one away takes a moment. The rest is for a slow disk. */
const longestMs = 60_000;

/** `pausesMs`: before each further try, when somebody holds the table. A table that fails does not stop the others. */
export async function emptyOldMonths(
  database: Database,
  kept: KeptDays,
  pausesMs: readonly number[],
  signal: AbortSignal,
): Promise<OldMonthsLeft> {
  const night = await beginNight(database, `${kept.entries} days`, signal);
  const waiting: HistoryMonth[] = [];
  const failures: unknown[] = [];
  for (const { table, keeps } of inOrder) {
    const look = () => night.run("read", (of) => filledIn(of, table, kept[keeps]));
    const [oldest, ...later] = await look();
    try {
      if (oldest !== undefined) {
        await emptyMonth(database, oldest, pausesMs, signal);
      }
      waiting.push(...later);
    } catch (error) {
      if (isTooSoon(error, database.engine)) {
        waiting.push(...(await look())); // Another server was here first, perhaps for the same month.
      } else {
        failures.push(error);
      }
    }
    signal.throwIfAborted();
  }
  for await (const { workspaceId, rows } of pagesOf(night, deleted, mostRows)) {
    await night.run("transaction", (of) => forgetRecords(of, workspaceId, rows, night.before));
  }
  if (failures.length > 0) {
    throw failures[0];
  }
  return { waiting };
}

const startOf = (engine: Engine, column: string, month: string, ahead: 0 | 1): string => {
  const day = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4)) - 1 + ahead, 1));
  const date = day.toISOString().slice(0, 10);
  return column === "month" ? `'${date}'` : `'${date} 00:00:00${engine === "postgres" ? "+00" : ""}'`;
};

/** Those with a row in them, the oldest first. The account of the app can read a month only through its table. */
async function filledIn({ engine, send }: Table, table: string, days: number): Promise<HistoryMonth[]> {
  const column = splitTables.find(({ name }) => name === table)?.column ?? "at";
  const all = await oldMonths((text) => send(text, []), engine, days);
  const filled: HistoryMonth[] = [];
  for (const one of all.filter((month) => month.table === table)) {
    const [from, to] = ([0, 1] as const).map((ahead) => startOf(engine, column, one.month, ahead));
    const { rows } = await send(
      `SELECT 1 AS found FROM ${table} WHERE ${column} >= ${from} AND ${column} < ${to} LIMIT 1`,
      [],
    );
    if (rows.length > 0) {
      filled.push(one);
    }
  }
  return filled;
}

async function emptyMonth(
  database: Database,
  { table, month }: HistoryMonth,
  pausesMs: readonly number[],
  signal: AbortSignal,
): Promise<void> {
  const pool = poolOf(database);
  const call = `CALL ${emptyingMonth.name}('${table}', '${month.slice(0, 4)}-${month.slice(4)}-01')`;
  for (let tries = 0; ; tries += 1) {
    try {
      await inTransaction(database.engine, pool, "transaction", (ask) => ask(call, []), { statementMs: longestMs });
      return;
    } catch (error) {
      const pauseMs = pausesMs[tries];
      if (!isConflict(error) || pauseMs === undefined) {
        throw error;
      }
      await sleep(pauseMs, undefined, { signal, ref: false });
    }
  }
}

/** Only those of which nothing is left. With a row of its history, somebody who got the ID again could read the old record. */
async function forgetRecords(
  { engine, send, words: { byId } }: Table,
  workspaceId: string,
  old: readonly OldRow[],
  before: string,
): Promise<void> {
  // The rows stay locked until they are removed. What another server has locked, it removes itself.
  const { rows: locked } = await send(
    `SELECT id FROM sys_record ${byId} WHERE workspace_id = ? AND id IN (${places(old.length)}) AND state = 'gone' ` +
      "AND ended_at < ? ORDER BY id FOR UPDATE SKIP LOCKED",
    [workspaceId, ...old.map(({ record }) => record), before],
  );
  const ids = locked.map(({ id }) => String(id));
  if (ids.length === 0) {
    return;
  }
  const found = await Promise.all(
    ofRecords.map((table) =>
      send(`SELECT DISTINCT record FROM ${table} WHERE workspace_id = ? AND record IN (${places(ids.length)})`, [
        workspaceId,
        ...ids,
      ]),
    ),
  );
  const left = new Set(found.flatMap(({ rows }) => rows.map(({ record }) => String(record))));
  const free = ids.filter((id) => !left.has(id));
  if (free.length > 0) {
    const from = engine === "postgres" ? "FROM sys_record" : `sys_record FROM sys_record ${byId}`;
    await send(`DELETE ${from} WHERE workspace_id = ? AND id IN (${places(free.length)})`, [workspaceId, ...free]);
  }
}
