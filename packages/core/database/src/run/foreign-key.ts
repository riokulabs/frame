// Adds a foreign key to a table that holds records (RFC 19 rules 9, 12 and 58).
import type { Engine } from "../connect/connect.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import { hasKey, type Query } from "./journal.ts";
import { RunStopped } from "./lease.ts";
import { dropKeyToOther, findBroken, type Sql } from "./sql.ts";
import type { About } from "./steps.ts";

type New = Extract<About, { key: unknown }>;
interface Server {
  readonly query: Query;
  readonly closeAfter: () => void;
}
const mostShown = 20;

/**
 * MariaDB does not look at the links that are there. So they are counted before and after, and with one that points
 * nowhere the key goes again. PostgreSQL looks by itself while it validates.
 */
export async function addKey(
  { query, closeAfter }: Server,
  engine: Engine,
  { table, key }: New,
  sql: Sql,
): Promise<void> {
  const find = findBroken(engine, table, key);
  const isBroken = async () => (await query(`${find} LIMIT 1`, [])).count > 0;
  const isThere = () => hasKey(query, engine, "fk", table.name, key.name);
  if (!(await isBroken())) {
    // A connection that checks no foreign keys would save a link into nowhere, so nobody else gets it.
    closeAfter();
    const [, validate] = sql;
    const missing = (await isThere()) ? (engine === "postgres" && validate ? [validate] : []) : sql;
    const refused = await unlessBroken(query, missing);
    if (!(await isBroken())) {
      if (refused !== undefined) {
        throw refused; // Somebody corrected it meanwhile. The next run validates again.
      }
      return;
    }
  }
  const error = await recordsLeft(query, table.name, key.columns[1] ?? "", find);
  if (await isThere()) {
    for (const statement of dropKeyToOther(engine, table, key)) {
      await query(statement, []);
    }
  }
  throw error;
}

/** Gives the error of a link that points nowhere, and throws every other. */
async function unlessBroken(query: Query, sql: Sql): Promise<DatabaseError | undefined> {
  try {
    for (const statement of sql) {
      await query(statement, []);
    }
    return undefined;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === "database.reference") {
      return error;
    }
    throw error;
  }
}

/** Only where they are, and nothing of what they hold. */
async function recordsLeft(query: Query, table: string, column: string, find: string): Promise<RunStopped> {
  const [all] = (await query(`SELECT count(*) AS count FROM (${find}) AS broken`, [])).rows;
  const { rows } = await query(`${find} ORDER BY 1, 2 LIMIT ${mostShown}`, []);
  return new RunStopped({
    code: "migration.records_left",
    message: `In ${all?.count} records of ${table}, ${column} points to a record that is not there.`,
    where: rows.map(({ workspace_id, id }) => ({ place: `${table}: workspace ${workspace_id}: record ${id}` })),
    fix: "Correct these records, and start again.",
  });
}
