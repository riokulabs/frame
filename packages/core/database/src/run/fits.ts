// A release knows if the database is right for it, and says that it is in use (RFC 19 rules 36 to 41).
import { type Database, type Engine, poolOf } from "../connect/connect.ts";
import type { History, MigrationProblem } from "../plan/plan.ts";
import { isOnlyChecking, namesOnServer, onServer, type Query, readJournal } from "./journal.ts";
import { isLeased } from "./lease.ts";

/** The hash of its last migration (rule 36). An app without one has no name that `contract` could know. */
const releaseOf = ({ finished }: History): string => finished.at(-1)?.migration.hash ?? "";

/** What keeps this release from using the database now, or nothing. It changes nothing (rule 41). */
export function fits(database: Database, { finished }: History): Promise<MigrationProblem | undefined> {
  return onServer(poolOf(database), database.engine, async (query) => {
    const names = await namesOnServer(query, database.engine);
    const isThere = names.has("sys_migration");
    // Before the journal: a run that takes the lease after this looks for this process once it has written its beginning.
    const isRunning = names.has("sys_migration_lease") && (await isLeased(query, database.engine));
    const lines = isThere ? await readJournal(query) : [];
    const known = new Set(finished.map(({ migration }) => migration.hash));
    // First, because waiting helps against the other one, and not against this.
    // The beginning of a run that was killed took nothing away yet (rule 45).
    const newer = lines.find(
      (line) => line.part === "contract" && !known.has(line.migration) && (isRunning || !isOnlyChecking(line)),
    );
    if (newer !== undefined) {
      return {
        code: "migration.release_too_old",
        message: "This database was changed for a newer release, and what this one uses may be gone.",
        where: [{ place: `migration ${newer.name}` }],
        fix: "Start a newer release, or go back to a backup.",
      };
    }
    const ended = lines.filter(({ part, step, isFinished }) => part === "expand" && step === "end" && isFinished);
    const applied = new Set(ended.map(({ migration }) => migration));
    const missing = finished.filter(({ migration }) => !applied.has(migration.hash ?? ""));
    if (isThere && missing.length === 0) {
      return;
    }
    return {
      code: "migration.not_applied",
      message: "This database does not have all migrations of this release yet.",
      where: missing.map(({ name }) => ({ file: `migrations/${name}.json` })),
      fix: "Expand the database with the files of this release.",
    };
  });
}

// The clock is that of the database (rule 44).
const dialects = {
  postgres: {
    now: "clock_timestamp()",
    gone: "clock_timestamp() - interval '60 seconds'",
    marks: ["$1", "$2"],
    onSame: "ON CONFLICT (id) DO UPDATE SET migration = EXCLUDED.migration, seen_at = EXCLUDED.seen_at",
  },
  mariadb: {
    now: "UTC_TIMESTAMP(3)",
    gone: "UTC_TIMESTAMP(3) - INTERVAL 60 SECOND",
    marks: ["?", "?"],
    onSame: "ON DUPLICATE KEY UPDATE migration = VALUES(migration), seen_at = VALUES(seen_at)",
  },
};

/** Without the table, no migration ran yet, and nothing can be taken away from anybody (rule 40). */
const withProcesses = (database: Database, work: (query: Query) => Promise<unknown>): Promise<void> =>
  onServer(poolOf(database), database.engine, async (query) => {
    if ((await namesOnServer(query, database.engine)).has("sys_process")) {
      await work(query);
    }
  });

/**
 * Says that this process uses this release. Call it before `fits` and every 15 seconds after that (rules 37 and 39). It
 * also takes away the rows of those that did not say so for a minute.
 */
export function announce(database: Database, history: History, processId: string): Promise<void> {
  const { now, gone, marks, onSame } = dialects[database.engine];
  return withProcesses(database, async (query) => {
    await query(`INSERT INTO sys_process (id, migration, seen_at) VALUES (${marks.join(", ")}, ${now}) ${onSame}`, [
      processId,
      releaseOf(history),
    ]);
    await query(`DELETE FROM sys_process WHERE seen_at <= ${gone}`, []);
  });
}

/** This process has stopped. */
export const withdraw = (database: Database, processId: string): Promise<void> =>
  withProcesses(database, (query) =>
    query(`DELETE FROM sys_process WHERE id = ${dialects[database.engine].marks[0]}`, [processId]),
  );

/** The releases that a process uses now. */
export async function releasesInUse(query: Query, engine: Engine): Promise<ReadonlySet<string>> {
  const text = `SELECT DISTINCT migration FROM sys_process WHERE seen_at > ${dialects[engine].gone}`;
  return new Set((await query(text, [])).rows.map(({ migration }) => String(migration)));
}
