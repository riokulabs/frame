// Takes months away that are empty and older than the history is kept. Each look at the history of a record goes through all months.
import type { Engine } from "../connect/connect.ts";
import type { Query } from "./journal.ts";
import { type HistoryMonth, monthsThere } from "./months-there.ts";

const dayMs = 24 * 60 * 60 * 1000;

/** The first day after the month, as a moment. */
const endOf = (month: string) => Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4)), 1);

/** Those of which even the last day is more than `days` ago, whether they are empty or not. */
export async function oldMonths(query: Query, engine: Engine, days: number): Promise<readonly HistoryMonth[]> {
  const { months, today } = await monthsThere(query, engine);
  return months.filter(({ month }) => endOf(month) < Date.parse(today) - days * dayMs);
}

/**
 * Does nothing if there is a row in it. The last look is while nobody else has the table, so no row can come in between.
 * `closeAfter` closes the connection of `query` at the end.
 */
export async function removeIfEmpty(
  query: Query,
  engine: Engine,
  { table, month }: HistoryMonth,
  closeAfter: () => void,
): Promise<void> {
  const part = engine === "postgres" ? `"${table}_${month}"` : `\`${table}\` PARTITION (\`p${month}\`)`;
  const isEmpty = async () => (await query(`SELECT 1 AS found FROM ${part} LIMIT 1`, [])).rows.length === 0;
  // Nobody has to wait for a month that stays.
  if (!(await isEmpty())) {
    return;
  }
  if (engine === "postgres") {
    // The table before its part, in the order in which everybody else takes them.
    await query(
      `DO $$ BEGIN
        LOCK TABLE ONLY "${table}" IN ACCESS EXCLUSIVE MODE;
        IF NOT EXISTS (SELECT 1 FROM ${part}) THEN DROP TABLE ${part}; END IF;
      END $$`,
      [],
    );
    return;
  }
  // The lease too, because each statement of a run looks into it first. With the connection, both locks end in every case.
  closeAfter();
  await query(`LOCK TABLES \`${table}\` WRITE, sys_migration_lease READ`, []);
  if (await isEmpty()) {
    await query(`ALTER TABLE \`${table}\` DROP PARTITION \`p${month}\``, []);
  }
}
