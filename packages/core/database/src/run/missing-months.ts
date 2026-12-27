// Makes the months of the history that are missing, so it does not matter how long nobody updates the app (RFC 63).
import { setTimeout as sleep } from "node:timers/promises";
import { type Database, type Engine, type Pool, poolOf } from "../connect/connect.ts";
import { splitTables } from "../tables/tables.ts";
import { inTransaction, isConflict } from "../transaction/transaction.ts";
import { type Query, readAsApp } from "./journal.ts";
import { addMonth, monthsAhead } from "./months.ts";
import { monthsThere } from "./months-there.ts";

export interface MonthsMade {
  /** How many are there after the one of now, without a gap. */
  readonly ahead: number;
  /** Why the first one that is missing could not be made. */
  readonly error?: unknown;
}

/** Of one month. Rows that were saved after the last month that was there are moved into the new one, and there can be many. */
const longestMonthMs = 600_000;

/** `pausesMs`: before each further try, when somebody holds the table. */
export async function makeMissingMonths(
  database: Database,
  pausesMs: readonly number[],
  signal: AbortSignal,
): Promise<MonthsMade> {
  const { engine } = database;
  // No connection is held between two steps. What has begun when `signal` is aborted ends as it would have.
  const pool: Pick<Pool, "use"> = {
    use: (run, _, place, isChange) => poolOf(database).use(run, signal, place, isChange),
  };
  const lookNow = () => readAsApp(pool, engine, (query) => look(query, engine));

  const add = async ({ table, day }: Missing): Promise<void> => {
    for (let tries = 0; ; tries += 1) {
      try {
        // Not in the turn of the transaction, which would try again by itself after a conflict. While a month waits for the
        // table, everybody else waits behind it, so only the pauses here say how often that happens.
        await inTransaction(engine, pool, "transaction", (ask) => ask(`CALL ${addMonth}('${table}', '${day}')`, []), {
          statementMs: longestMonthMs,
        });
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
  const found = await lookNow();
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
  const { ahead } = await lookNow();
  const [error] = failed.values();
  return { ahead, error };
}

interface Missing {
  readonly table: string;
  /** The first of the month. */
  readonly day: string;
}

async function look(query: Query, engine: Engine): Promise<{ missing: readonly Missing[]; ahead: number }> {
  const { months, today } = await monthsThere(query, engine);
  const there = new Set(months.map(({ table, month }) => `${table} ${month}`));
  const [year = 0, month = 0] = today.split("-").map(Number);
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
