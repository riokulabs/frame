// A release knows if the database is right for it, and says that it is in use (RFC 19 rules 36 to 41).
import { safeText } from "@unpublished/contracts";
import { type Database, type Engine, type Pool, poolOf } from "../connect/connect.ts";
import type { History, MigrationProblem } from "../plan/plan.ts";
import { quoted } from "../tables/tables.ts";
import { formsOf } from "../transaction/transaction.ts";
import { askForm, type FormRange, ownRange } from "./form.ts";
import { isOnlyChecking, namesOnServer, type Query, readAsApp, readJournal, saveAsApp } from "./journal.ts";
import { isLeased } from "./lease.ts";
import { madeBefore } from "./months.ts";

/** The hash of its last migration (rule 36). An app without one has no name that `contract` could know. */
const releaseOf = ({ finished }: History): string => finished.at(-1)?.migration.hash ?? "";

/** What keeps this release from using the database now, or nothing. It changes nothing (rule 41). */
export const fits = (database: Database, history: History): Promise<MigrationProblem | undefined> =>
  fitsOver({ pool: poolOf(database), engine: database.engine }, history);

/** The server, and the way to it. */
export interface ServerAccess {
  readonly pool: Pick<Pool, "use">;
  readonly engine: Engine;
}

export async function fitsOver(
  server: ServerAccess,
  { finished }: History,
  range?: FormRange,
): Promise<MigrationProblem | undefined> {
  const { pool, engine } = server;
  const problem = await askForm(server, readAsApp, "serve", range);
  if (problem !== undefined) {
    return problem;
  }
  return readAsApp(pool, engine, async (query) => {
    const names = await namesOnServer(query, engine);
    const isThere = names.has("sys_migration");
    const before = await madeBefore(query, engine);
    if (before !== undefined) {
      return before;
    }
    // Before the journal: a run that takes the lease after this looks for this process once it has written its beginning.
    const isRunning = names.has("sys_migration_lease") && (await isLeased(query, engine));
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
    ago: (seconds: number) => `clock_timestamp() - interval '${seconds} seconds'`,
    // Cut off after the milliseconds, and never rounded up: `contract` compares two of them.
    moment: `to_char(clock_timestamp(), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    mark: (at: number) => `$${at}`,
    settled: (value: string) => `${value}::timestamptz`,
    since: (at: number) => `clock_timestamp() - $${at} * interval '1 second'`,
    onSame: (columns: readonly string[]) =>
      `ON CONFLICT (id) DO UPDATE SET ${columns.map((name) => `${name} = EXCLUDED.${name}`).join(", ")}`,
  },
  mariadb: {
    now: "UTC_TIMESTAMP(3)",
    ago: (seconds: number) => `UTC_TIMESTAMP(3) - INTERVAL ${seconds} SECOND`,
    moment: "CAST(UTC_TIMESTAMP(3) AS CHAR)",
    mark: () => "?",
    settled: (value: string) => value,
    since: () => "UTC_TIMESTAMP(3) - INTERVAL ? SECOND",
    onSame: (columns: readonly string[]) =>
      `ON DUPLICATE KEY UPDATE ${columns.map((name) => `${name} = VALUES(${name})`).join(", ")}`,
  },
};

/** The time by the clock of this database, as it can be compared with `settled_at`. */
export const momentIn = async (query: Query, engine: Engine): Promise<string> =>
  String((await query(`SELECT ${dialects[engine].moment} AS moment`, [])).rows[0]?.["moment"]);

/** What a process says of itself, for whoever wants to know which servers run. */
export interface ProcessAbout {
  /** The version of the app. A command does not say it. */
  readonly release?: string;
  readonly role: "web" | "command";
  /** That of the computer. Two processes can have the same. */
  readonly name: string;
  /** Which one it is, if one start runs several. */
  readonly number?: number | undefined;
  /** Which work at fixed times it has. Absent if it runs no jobs. */
  readonly plan?: string;
}
interface ProcessRow extends ProcessAbout {
  /** All that it may open at once, also the one for its signs of life. */
  readonly connections: number;
}
/** A sign that cannot be written would make a process that runs look gone. So the name always fits. */
function nameThatFits({ name, number }: Pick<ProcessAbout, "name" | "number">): string {
  const end = number === undefined ? "" : `/${number}`;
  return [...name.replace(/\p{Cc}/gu, "")].slice(0, 190 - end.length).join("") + end;
}

/** In seconds. A process that said nothing for so long is silent. */
const silentAfter = 60;
/**
 * In seconds. Until then the row of a silent process stays, because after an outage of the database every row is old, and
 * `contract` has to see whose process may still live.
 */
const forgottenAfter = 24 * 3600;

/** Gives false without the table: no migration ran yet, and nothing can be taken away from anybody (rule 40). */
const withProcesses = ({ pool, engine }: ServerAccess, work: (query: Query) => Promise<unknown>): Promise<boolean> =>
  saveAsApp(pool, engine, async (query) => {
    const isThere = (await namesOnServer(query, engine)).has("sys_process");
    if (isThere) {
      await work(query);
    }
    return isThere;
  });

/**
 * Says that this process uses this release. Call it before `fits`, and let `startSigns` repeat it after that. It also takes
 * away the rows of those that did not say so for a day. If this version must not use one of the databases, it gives the reason, and has
 * written nothing.
 */
export async function announce(
  database: Database,
  history: History,
  processId: string,
  about?: ProcessAbout,
  /** The database with the list of companies, if it is another one. Its connections count too. */
  control?: Database,
  range = ownRange,
): Promise<MigrationProblem | undefined> {
  const { engine } = database;
  const pool = poolOf(database);
  for (const one of control === undefined ? [database] : [database, control]) {
    const problem = await askForm({ pool: poolOf(one), engine: one.engine }, readAsApp, "serve", range);
    // A list that no run has finished yet is looked at behind this: it can be the wrong one, and then waiting does not help.
    if (problem !== undefined && (one === database || problem.code !== "migration.not_applied")) {
      return problem;
    }
  }
  // The table of such a database has no place for this. `fits` says what to do.
  if ((await readAsApp(pool, engine, (query) => madeBefore(query, engine))) === undefined) {
    const connections = pool.mostConnections + (control === undefined ? 0 : poolOf(control).mostConnections);
    await announceOver({ pool, engine }, history, processId, about && { ...about, connections }, { own: range.own });
  }
  return undefined;
}

export async function announceOver(
  server: ServerAccess,
  history: History,
  processId: string,
  about?: ProcessRow,
  /** The form that it knows, and up to when all its transactions have ended. */
  { own, settledAt }: { readonly own: number; readonly settledAt?: string | undefined } = ownRange,
): Promise<void> {
  const { now, ago, mark, since, onSame } = dialects[server.engine];
  const said = about && [
    ...[about.release ?? null, own, about.role, nameThatFits(about), about.connections],
    about.plan ?? null,
  ];
  // Quoted, because `release` is a word of its own for MariaDB.
  const ofAbout = ["release", "form", "role", "name", "connections", "plan"].map((name) => quoted(server.engine, name));
  const columns = [
    "migration",
    ...(said === undefined ? [] : ofAbout),
    ...(settledAt === undefined ? [] : ["settled_at"]),
  ];
  const settled = settledAt === undefined ? [] : [settledAt];
  const values = [processId, releaseOf(history), ...(said ?? []), ...settled];
  // `started_at` stays as it was written first. The counter of a process begins when it starts.
  const first = said === undefined ? [] : [{ name: "started_at", value: since(values.length + 1) }];
  const names = ["id", ...columns, ...first.map(({ name }) => name), "seen_at"];
  const places = [...values.map((_, at) => mark(at + 1)), ...first.map(({ value }) => value), now];
  const given = [...values, ...(said === undefined ? [] : [Math.round(performance.now() / 1000)])];
  const isSaved = await withProcesses(server, (query) =>
    query(
      `INSERT INTO sys_process (${names.join(", ")}) VALUES (${places.join(", ")}) ${onSame([...columns, "seen_at"])}`,
      given,
    ),
  );
  if (isSaved) {
    // On its own: MariaDB looks at every row to delete one, and would wait for those that others are just writing, who wait for ours.
    await saveAsApp(server.pool, server.engine, (query) =>
      query(`DELETE FROM sys_process WHERE seen_at <= ${ago(forgottenAfter)}`, []),
    );
  }
}

/**
 * This process has stopped, and saves nothing from now on. If a transaction still runs, its row stays, and counts as one that is
 * gone after a minute: `contract` would not wait for that transaction otherwise.
 */
export async function withdraw(database: Database, processId: string, control?: Database): Promise<void> {
  const pool = poolOf(database);
  const forms = [pool, ...(control === undefined ? [] : [poolOf(control)])].map((one) => formsOf(one));
  if (forms.map((one) => one?.close() ?? true).includes(false)) {
    return;
  }
  // Beside those that are counted, because they save nothing any more.
  const beside: ServerAccess["pool"] = { use: (run, signal) => pool.use(run, signal) };
  await withProcesses({ pool: beside, engine: database.engine }, (query) =>
    query(`DELETE FROM sys_process WHERE id = ${dialects[database.engine].mark(1)}`, [processId]),
  );
}

/** The releases that a process uses now. */
export async function releasesInUse(query: Query, engine: Engine): Promise<ReadonlySet<string>> {
  const text = `SELECT DISTINCT migration FROM sys_process WHERE seen_at > ${dialects[engine].ago(silentAfter)}`;
  return new Set((await query(text, [])).rows.map(({ migration }) => String(migration)));
}

export interface FoundProcess {
  readonly id: string;
  /** That of its computer, or its ID. */
  readonly name: string;
  /** It said nothing for a minute. It may still live. */
  readonly isSilent: boolean;
}

/** All that did not take their row away. */
export async function processesIn(query: Query, engine: Engine): Promise<readonly FoundProcess[]> {
  const text = `SELECT id, name, CASE WHEN seen_at <= ${dialects[engine].ago(silentAfter)} THEN 1 ELSE 0 END AS silent
    FROM sys_process`;
  return (await query(text, [])).rows.map(({ id, name, silent }) => ({
    ...{ id: String(id), name: String(name ?? id), isSilent: Number(silent) === 1 },
  }));
}

/** What `contract` has to know of a process before it takes away what an older form of our own tables has. */
export interface FoundForm extends FoundProcess {
  /** The newest that it knows. */
  readonly form?: number;
  /** All that it began before `since` has ended. */
  readonly isSettled: boolean;
}
export async function processForms(query: Query, engine: Engine, since?: string): Promise<readonly FoundForm[]> {
  const { ago, mark, settled } = dialects[engine];
  const text = `SELECT id, name, form, CASE WHEN seen_at <= ${ago(silentAfter)} THEN 1 ELSE 0 END AS silent,
    ${since === undefined ? "0" : `CASE WHEN settled_at > ${settled(mark(1))} THEN 1 ELSE 0 END`} AS settled FROM sys_process ORDER BY id`;
  return (await query(text, since === undefined ? [] : [since])).rows.map((row) => ({
    id: String(row["id"]),
    name: safeText(String(row["name"] ?? row["id"])),
    isSilent: Number(row["silent"]) === 1,
    isSettled: Number(row["settled"]) === 1,
    ...(row["form"] === null ? {} : { form: Number(row["form"]) }),
  }));
}

export interface SilentProcess {
  readonly id: string;
  readonly release: string;
}

/** Those that said nothing for a minute and did not take their row away. They may still live. */
export async function silentProcesses(query: Query, engine: Engine): Promise<readonly SilentProcess[]> {
  const text = `SELECT id, migration FROM sys_process WHERE seen_at <= ${dialects[engine].ago(silentAfter)}`;
  return (await query(text, [])).rows.map(({ id, migration }) => ({ id: String(id), release: String(migration) }));
}

/** Takes away the row of a process that is still silent. */
export async function removeSilent(query: Query, engine: Engine, id: string): Promise<void> {
  const { ago, mark } = dialects[engine];
  await query(`DELETE FROM sys_process WHERE id = ${mark(1)} AND seen_at <= ${ago(silentAfter)}`, [id]);
}
