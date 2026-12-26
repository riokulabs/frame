// Whether a program such as PgBouncer stands between a run and the server, and shares the connection of the run with others
// (RFC 19 rule 14).
import type { Connection, Engine, Pool } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { DatabaseError } from "../transaction/transaction.ts";

/** What the server calls this connection now. */
export const numberOf: Readonly<Record<Engine, string>> = {
  postgres: "pg_catalog.pg_backend_pid()",
  mariadb: "CONNECTION_ID()",
};
/** When a connection opens, there are 4 bytes for the number, and that of MariaDB can become larger. */
export const asNumber = (value: unknown): number => Number(BigInt.asUintN(32, BigInt(String(value))));

const why =
  "Its settings, such as how long it waits for a table, can get lost there, and stay on a connection that others get.";
const fix =
  "give databaseHost and databasePort of PostgreSQL or MariaDB itself for this command. The app can stay as it is.";

/** It does not say whether that program shares connections: some keep one for as long as the client stays. */
export const programBetween: MigrationProblem = {
  code: "migration.shared_connection",
  message: `A program such as PgBouncer stands between this command and the database. If it shares connections, a migration must not go through it. ${why}`,
  where: [{ place: 'settings["core"]' }],
  fix,
};
export const connectionShared: MigrationProblem = {
  ...programBetween,
  message: `A program such as PgBouncer shares the connection of this command with others, so it stopped. ${why} What was finished stays, and the next run goes on there.`,
};

/** Asks before anything is set. False if nobody can say. */
export async function hasProgramBetween(pool: Pick<Pool, "use">, engine: Engine): Promise<boolean> {
  try {
    return await pool.use(async (connection) => {
      const opened = await connection.openedAs?.();
      const { rows } = await connection.query(`SELECT ${numberOf[engine]} AS number`, []);
      return opened !== undefined && asNumber(rows[0]?.["number"]) !== asNumber(opened);
    });
  } catch (error) {
    if (error instanceof DatabaseError) {
      return false;
    }
    throw error;
  }
}

/** Remembers the number of each connection. `isSame` is false once the server has given another one. */
export function numbersSeen() {
  const seen = new WeakMap<Connection, number>();
  return {
    isSame(connection: Connection, value: unknown): boolean {
      const now = asNumber(value);
      const before = seen.get(connection) ?? now;
      seen.set(connection, before);
      return before === now;
    },
  };
}
