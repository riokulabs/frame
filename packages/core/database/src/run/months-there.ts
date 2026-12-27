// Which months the tables of the history have, by the clock of the database.
import type { Engine } from "../connect/connect.ts";
import { splitTables } from "../tables/tables.ts";
import type { Query } from "./journal.ts";

export interface HistoryMonth {
  readonly table: string;
  /** Such as "202612". */
  readonly month: string;
}

const tables = splitTables.map(({ name }) => `'${name}'`).join(", ");
const parts: Readonly<Record<Engine, string>> = {
  postgres: `SELECT p.relname AS split, c.relname AS part, to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS today
    FROM pg_catalog.pg_inherits i JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
    JOIN pg_catalog.pg_class p ON p.oid = i.inhparent JOIN pg_catalog.pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = current_schema() AND p.relname IN (${tables})`,
  mariadb: `SELECT table_name AS split, partition_name AS part, DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d') AS today
    FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name IN (${tables})`,
};

/** Without the part for everything later, which is no month. `today` is such as "2026-12-27". */
export async function monthsThere(
  query: Query,
  engine: Engine,
): Promise<{ months: readonly HistoryMonth[]; today: string }> {
  const { rows } = await query(parts[engine], []);
  const months = rows
    .map(({ split, part }) => ({ table: String(split), month: String(part).slice(-6) }))
    .filter(({ month }) => /^\d{6}$/.test(month));
  return { months, today: String(rows[0]?.today) };
}

const dayMs = 24 * 60 * 60 * 1000;

/** The first day after the month, as a moment. */
const endOf = (month: string) => Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4)), 1);

/** Those of which even the last day is more than `days` ago, whether they are empty or not. The oldest first. */
export async function oldMonths(query: Query, engine: Engine, days: number): Promise<readonly HistoryMonth[]> {
  const { months, today } = await monthsThere(query, engine);
  return months
    .filter(({ month }) => endOf(month) < Date.parse(today) - days * dayMs)
    .toSorted((a, b) => Number(a.month) - Number(b.month));
}
