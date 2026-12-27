// Whether the databases of an app can be used at this moment, for the state of the app (RFC 30 rule 35).
import { type Database, poolOf } from "../connect/connect.ts";
import type { History, MigrationProblem } from "../plan/plan.ts";
import { busy, DatabaseError, isFull } from "../transaction/transaction.ts";
import { fitsOver } from "./fits.ts";
import { readAsApp } from "./journal.ts";
import { hasNoRights, noRights } from "./no-rights.ts";

export interface LookedAt {
  readonly database: Database;
  /** The database with the list of companies, if it is another one. */
  readonly control?: Database;
  readonly history: History;
}

/**
 * Gives what keeps this release from using the database, or nothing. It throws `database.unavailable` if a server cannot be
 * reached, and `database.busy` if one answers but has no connection left. It looks beside the pool, so a busy app is no reason.
 * Aborted, or when one of the two has failed, it breaks off what still goes on, and it ends only when nothing of it is left.
 */
export async function lookAtDatabases(
  { database, control, history }: LookedAt,
  signal: AbortSignal,
): Promise<MigrationProblem | undefined> {
  const failed = new AbortController();
  const ends = AbortSignal.any([signal, failed.signal]);
  const beside = (one: Database) => {
    const pool = poolOf(one);
    return { use: <T>(run: Parameters<typeof pool.useBeside<T>>[0]) => pool.useBeside(run, ends) };
  };
  const errors: unknown[] = [];
  const orFail = (error: unknown) => {
    errors.push(error); // The first one says why. The other one was perhaps only broken off.
    failed.abort();
    return undefined;
  };
  const [problem] = await Promise.all([
    fitsOver({ pool: beside(database), engine: database.engine }, history).catch(orFail),
    control && readAsApp(beside(control), control.engine, (query) => query("SELECT 1 AS one", [])).catch(orFail),
  ]);
  if (errors.length > 0) {
    const [error] = errors;
    if (hasNoRights(error)) {
      const { otherReason, ...problem } = noRights;
      return { ...problem, where: [], fix: `${problem.fix} ${otherReason}` };
    }
    throw error instanceof DatabaseError && isFull(error.cause) ? busy() : error;
  }
  return problem;
}
