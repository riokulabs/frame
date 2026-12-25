// A running app makes the months of the history itself, so it does not matter how long nobody updates it (RFC 63).
import { setTimeout as sleep } from "node:timers/promises";
import { type Database, type Engine, poolOf } from "../connect/connect.ts";
import { splitTables } from "../tables/tables.ts";
import { DatabaseError, isConflict } from "../transaction/transaction.ts";
import { usualWaits } from "./carry-out.ts";
import { onServer, type Query } from "./journal.ts";
import { addMonth, monthsAhead } from "./months.ts";

/** With fewer, somebody has to look: making them has failed for months by then. */
const enoughMonths = 3;
const hourMs = 3_600_000;

export interface FewMonths {
  /** How many are there after the one of now. */
  readonly months: number;
  /** Why no more could be made, if the database said so. */
  readonly code?: string;
}
export interface KeptMonths {
  /** Lets the step that runs come to its end, and begins no other one. */
  stop(): Promise<void>;
}
/** A test makes them shorter. */
export interface MonthLimits {
  /** Before each further try, when somebody holds the table. */
  readonly pausesMs: readonly number[];
  readonly untilNextMs: () => number;
}

/** Some time from 2 to 4 in the night, in UTC. Not at the same moment on each server. */
const untilNightMs = () => 24 * hourMs - ((Date.now() - 2 * hourMs) % (24 * hourMs)) + Math.random() * 2 * hourMs;

/**
 * Looks now and each night whether the months are there, and makes those that are missing. It does not keep the program
 * alive. `onFew` is called each time when too few are ahead. A database that is away is no reason: the signs say that.
 */
export function keepMonths(
  database: Database,
  onFew: (few: FewMonths) => void,
  { pausesMs, untilNextMs }: MonthLimits = { pausesMs: usualWaits.pausesMs, untilNextMs: untilNightMs },
): KeptMonths {
  const { engine } = database;
  const stop = new AbortController();
  const { signal } = stop;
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
  const keep = async (): Promise<void> => {
    let found = await step((query) => look(query, engine));
    if (found.missing.length === 0) {
      return;
    }
    let code: string | undefined;
    try {
      for (const one of found.missing) {
        signal.throwIfAborted();
        await add(one);
      }
    } catch (error) {
      signal.throwIfAborted();
      code = error instanceof DatabaseError ? error.code : "system.unexpected";
    }
    found = await step((query) => look(query, engine));
    if (found.ahead < enoughMonths) {
      onFew({ months: found.ahead, ...(code !== undefined && { code }) });
    }
  };

  let timer: NodeJS.Timeout | undefined;
  let running = Promise.resolve();
  const begin = () => {
    running = keep()
      .catch(() => {}) // The next night it looks again.
      .then(() => {
        if (!signal.aborted) {
          timer = setTimeout(begin, untilNextMs()).unref();
        }
      });
  };
  begin();
  return {
    async stop() {
      stop.abort();
      clearTimeout(timer);
      await running;
    },
  };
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
