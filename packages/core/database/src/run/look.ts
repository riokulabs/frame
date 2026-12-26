// Whether the databases of an app can be used at this moment, for the state of the app (RFC 30 rule 35).
import { type Database, poolOf } from "../connect/connect.ts";
import type { History, MigrationProblem } from "../plan/plan.ts";
import { busy, DatabaseError, isFull } from "../transaction/transaction.ts";
import { fitsOver } from "./fits.ts";
import { onServer } from "./journal.ts";

export interface LookedAt {
  readonly database: Database;
  /** The database with the list of companies, if it is another one. */
  readonly control?: Database;
  readonly history: History;
}

/**
 * Gives what keeps this release from using the database, or nothing. It throws `database.unavailable` if a server cannot be
 * reached, and `database.busy` if one answers but has no connection left. It looks beside the pool, so a busy app is no reason,
 * and aborted, it leaves no connection behind.
 */
export async function lookAtDatabases(
  { database, control, history }: LookedAt,
  signal: AbortSignal,
): Promise<MigrationProblem | undefined> {
  const beside = (one: Database) => {
    const pool = poolOf(one);
    return { use: <T>(run: Parameters<typeof pool.useBeside<T>>[0]) => pool.useBeside(run, signal) };
  };
  try {
    const looks = [
      fitsOver({ pool: beside(database), engine: database.engine }, history),
      control && onServer(beside(control), control.engine, (query) => query("SELECT 1 AS one", [])),
    ] as const;
    return (await Promise.all(looks))[0];
  } catch (error) {
    throw error instanceof DatabaseError && isFull(error.cause) ? busy() : error;
  }
}
