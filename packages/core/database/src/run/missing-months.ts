// Makes the months of the history that are missing, so it does not matter how long nobody updates the app (RFC 63).
import { setTimeout as sleep } from "node:timers/promises";
import { type Database, type Engine, poolOf } from "../connect/connect.ts";
import { splitTables } from "../tables/tables.ts";
import { isConflict } from "../transaction/transaction.ts";
import { onServer, type Query } from "./journal.ts";
import { addMonth, monthsAhead } from "./months.ts";

export interface MonthsMade {
  /** How many are there after the one of now, without a gap. */
  readonly ahead: number;
  /** Why the first one that is missing could not be made. */
  readonly error?: unknown;
}

/** `pausesMs`: before each further try, when somebody holds the table. */
export async function makeMissingMonths(
  database: Database,
  pausesMs: readonly number[],
  signal: AbortSignal,
): Promise<MonthsMade> {
  const { engine } = database;
  // No connection is held between two steps.
  const step = <T>(work: (query: Query) => Promise<T>) =>
    onServer({ use: (run) => poolOf(database).use(run, signal) }, engine, work);

  const add = async ({ table, day }: Missing): Promise<void> => {
    for (let tries = 0; ; tries += 1) {
      try {
        await step((query) => query(`CALL ${addMonth}('${table}', '${day}')`, []));
        return;
      } catch (error) {
        const pauseMs = pausesMs[tries];
        if (!isConflict(error) || pauseMs === undefined) {
          throw error;
        }
        await sleep(pauseMs, undefined, { signal, ref: false });
      }
    }
  };
  const found = await step((query) => look(query, engine));
  if (found.missing.length === 0) {
    return { ahead: found.ahead };
  }
  // A table that somebody holds does not keep the others from their months.
  const failed = new Map<string, unknown>();
  for (const one of found.missing) {
    signal.throwIfAborted();
    if (!failed.has(one.table)) {
      await add(one).catch((error: unknown) => failed.set(one.table, error));
    }
  }
  signal.throwIfAborted();
  const { ahead } = await step((query) => look(query, engine));
  const [error] = failed.values();
  return { ahead, error };
}

interface Missing {
  readonly table: string;
  /** The first of the month. */
  readonly day: string;
}

const tables = splitTables.map(({ name }) => `'${name}'`).join(", ");
/** Each part of each table, with the month of now by the clock of the database. */
const parts: Readonly<Record<Engine, string>> = {
  postgres: `SELECT p.relname AS split, c.relname AS part, to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM') AS now
    FROM pg_catalog.pg_inherits i JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
    JOIN pg_catalog.pg_class p ON p.oid = i.inhparent JOIN pg_catalog.pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = current_schema() AND p.relname IN (${tables})`,
  mariadb: `SELECT table_name AS split, partition_name AS part, DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m') AS now
    FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name IN (${tables})`,
};

async function look(query: Query, engine: Engine): Promise<{ missing: readonly Missing[]; ahead: number }> {
  const { rows } = await query(parts[engine], []);
  const there = new Set(rows.map(({ split, part }) => `${split} ${String(part).slice(-6)}`));
  const [year = 0, month = 0] = String(rows[0]?.now).split("-").map(Number);
  const days = Array.from({ length: monthsAhead + 1 }, (_, ahead) =>
    new Date(Date.UTC(year, month - 1 + ahead, 1)).toISOString().slice(0, 10),
  );
  const isThere = (table: string, day: string) => there.has(`${table} ${day.slice(0, 7).replace("-", "")}`);
  const missing = splitTables.flatMap(({ name: table }) =>
    days.filter((day) => !isThere(table, day)).map((day) => ({ table, day })),
  );
  // Only those without a gap count: what comes after it stands in the wrong part.
  const gap = days.slice(1).findIndex((day) => missing.some((one) => one.day === day));
  return { missing, ahead: gap === -1 ? monthsAhead : gap };
}
