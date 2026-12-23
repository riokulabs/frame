// Running a migration (RFC 19). This is what the rest of the package uses.
import { randomBytes } from "node:crypto";
import { type DatabaseOptions, type Engine, openPool } from "../connect/connect.ts";
import { checkGiven, type History, type MigrationProblem, type Outcome } from "../plan/plan.ts";
import { quoted } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import { type Finished, hashOf } from "./carry-out.ts";
import { expandLater } from "./change-tables.ts";
import { createAll } from "./first-run.ts";
import { type Line, makeJournal, namesOnServer, onServer, type Query, readJournal } from "./journal.ts";
import { type Lease, RunStopped, takeLease } from "./lease.ts";

export { announce, fits, withdraw } from "./fits.ts";
export { type Fill, type Step, type Steps, stepsOf } from "./steps.ts";

export interface RunOptions {
  /** With the account that may change tables. */
  readonly database: Omit<DatabaseOptions, "keyOf" | "max" | "signal">;
  readonly history: History;
}
export interface RunResult {
  readonly done: readonly string[]; // the names of the files
}

const closeMs = 5000;

/**
 * Brings the database to the last finished migration, so that the release before it goes on. A run that was killed goes
 * on where it stopped (rules 20 and 61). Throws a `DatabaseError` when the server cannot be used, and then it can be started again.
 */
export async function expand({ database, history }: RunOptions): Promise<Outcome<RunResult>> {
  const { engine } = database;
  const given = checkGiven(history);
  if (!given.ok) {
    return given;
  }
  const { finished } = given.history;
  if (finished.length === 0) {
    return { ok: true, done: [] };
  }
  const pool = await openPool({ ...database, max: 2 });
  try {
    // Before anything is written: this can be the database of another app.
    await onServer(pool, engine, async (query) => {
      if ((await namesOnServer(query, engine)).has("sys_migration")) {
        refuseUnknown(await readJournal(query), finished);
      }
    });
    await onServer(pool, engine, async (query) => {
      await tryTables(query, engine);
      await makeJournal(query, engine);
    });
    const lease = await takeLease(pool, engine);
    try {
      return await expandWith(lease, engine, finished);
    } finally {
      await lease.giveBack();
    }
  } catch (error) {
    if (error instanceof RunStopped) {
      return { ok: false, problems: [error.problem] };
    }
    throw error;
  } finally {
    await pool.close(AbortSignal.timeout(closeMs));
  }
}

const stop = (problem: MigrationProblem) => new RunStopped(problem);

/** Rule 27, for a hash in the journal that no file has. */
function refuseUnknown(lines: readonly Line[], finished: Finished): void {
  const known = new Set(finished.map(({ migration }) => hashOf(migration)));
  if (lines.some(({ migration }) => !known.has(migration))) {
    throw stop({
      code: "migration.changed",
      message: "This database has a migration that is not among the files of the app.",
      where: [{ file: "migrations" }],
      fix: "Check that this is the database of this app. If it is, bring the file back from Git.",
    });
  }
}

const newName = () => `sys_try_${randomBytes(5).toString("hex")}`;

/** Finds out if the account may change tables (rule 15). A table that is there is never touched. */
export async function tryTables(query: Query, engine: Engine, nameOf: () => string = newName): Promise<void> {
  const names = await namesOnServer(query, engine);
  let name = nameOf();
  while (names.has(name)) {
    name = nameOf();
  }
  const table = quoted(engine, name);
  try {
    await query(`CREATE TABLE ${table} (a int NOT NULL)`, []);
    await query(`CREATE INDEX ${quoted(engine, `${name}_ix`)} ON ${table} (a)`, []);
    await query(`ALTER TABLE ${table} ADD COLUMN b int`, []);
    await query(`DROP TABLE ${table}`, []);
  } catch (error) {
    if (!(error instanceof DatabaseError) || error.code !== "database.failed") {
      throw error;
    }
    throw stop({
      code: "migration.not_allowed",
      message: "This account may not make, change and drop tables in this database.",
      where: [],
      fix: "Use an account that may change tables.",
    });
  }
}

async function expandWith(lease: Lease, engine: Engine, finished: Finished): Promise<Outcome<RunResult>> {
  const [lines, names] = await lease.hold(async (query) => [
    await readJournal(query),
    await namesOnServer(query, engine),
  ]);
  refuseUnknown(lines, finished);
  const expanded = new Set(lines.filter(({ part, step }) => part === "expand" && step === "end").map(hashIn));
  // A first run that stopped goes on with the model that it began with, also when there are more files now (rule 61).
  const begun = lines.find(({ part, step }) => part === "expand" && step === "begin");
  const at = begun === undefined ? -1 : finished.findIndex(({ migration }) => hashOf(migration) === begun.migration);
  const isFirst = expanded.size === 0;
  const past = !isFirst ? [] : begun === undefined ? finished : finished.slice(0, at + 1);
  if (isFirst) {
    await createAll({ lease, engine, lines, names }, past);
  }
  const later = finished.filter((one) => !past.includes(one) && !expanded.has(hashOf(one.migration)));
  await expandLater(lease, engine, finished, later);
  return { ok: true, done: [...past, ...later].map(({ name }) => name) };
}

const hashIn = ({ migration }: Line) => migration;
