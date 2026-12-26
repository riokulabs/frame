// How the promised work stands in all companies together, for the state of an app (RFC 30 rule 36, RFC 43 rules 95 and 96). It
// names no company, and gives neither an input nor the text of an error. Every process asks this again and again, so each
// question finds its rows by an index, also beside a million jobs that have time.
import { type Database, type Pool, poolOf } from "../connect/connect.ts";
import { type Table, tableOf } from "../jobs/jobs.ts";
import { inTransaction } from "../transaction/transaction.ts";
import { namesNow } from "./plans.ts";
import { momentIn } from "./table.ts";

/** Work at fixed times that has failed, and was not done since. */
export interface FailingSchedule {
  readonly name: string;
  /** Of the latest failure. */
  readonly code: string;
  /** When the first of them failed. */
  readonly since: string;
  /** In so many it fails. */
  readonly workspaces: number;
}
export interface WorkNow {
  /** How long the oldest work is due that nobody has begun. Absent if none is due. */
  readonly oldestMs?: number;
  /** How many jobs have failed in the last 24 hours. */
  readonly failed: number;
  /** What fails longest comes first, 20 at most. */
  readonly schedules: readonly FailingSchedule[];
}

const mostNames = 20;
const day = 86_400_000;

/** Beside the pool, so it also gets its answer while every connection of the app is in use. Aborted, it leaves none behind. */
export function workNow(database: Database, signal: AbortSignal, answerMs: number): Promise<WorkNow> {
  const { engine } = database;
  const pool = poolOf(database);
  const beside: Pool = { use: (run) => pool.useBeside(run, signal), close: async () => {} };
  return inTransaction(engine, beside, "read", (query, work) => lookAtWork(tableOf(engine, query, work)), {
    ...{ statementMs: answerMs, signal },
  });
}

/** Behind `workNow`, for a test that looks at the plan of each statement. */
export async function lookAtWork(table: Table): Promise<WorkNow> {
  const ages = [await oldestJob(table, "waiting"), await oldestJob(table, "later"), await oldestTime(table)];
  // One that is due later has an age below 0.
  const due = ages.filter((age) => age !== undefined && age >= 0) as number[];
  return {
    ...(due.length > 0 && { oldestMs: Math.max(...due) }),
    failed: await failedJobs(table),
    schedules: await failing(table),
  };
}

const ageIn = (value: unknown) => ((value ?? null) === null ? undefined : Number(value));
/** Once for the whole statement, so PostgreSQL can look for it in an index. */
const onceIn = ({ engine }: Table, moment: string) => (engine === "postgres" ? `(SELECT ${moment})` : moment);

/** One step in the index for each company. Asked for all at once, both servers read every job. */
async function oldestJob({ send, words }: Table, state: "waiting" | "later"): Promise<number | undefined> {
  const { rows } = await send(
    `SELECT ${words.since("MIN(o.at)")} AS age FROM (SELECT (SELECT j.at FROM sys_job j ${words.byWorkspace} ` +
      `WHERE j.state = '${state}' AND j.workspace_id = w.workspace_id ORDER BY j.state, j.workspace_id, j.at, j.id LIMIT 1) AS at ` +
      "FROM sys_workspace w WHERE w.state = 'active') o",
    [],
  );
  return ageIn(rows[0]?.["age"]);
}

/**
 * A time that is due and has no run. While the last run goes on, it is left out and does not count, and one that waits counts as
 * every job. The limit is never reached: with it, the job is looked up for those few rows alone.
 */
async function oldestTime(table: Table): Promise<number | undefined> {
  const { engine, send, words } = table;
  const names = await namesNow(table);
  if (names.length === 0) {
    return undefined;
  }
  const next = engine === "postgres" ? "next" : "`next`";
  const { rows } = await send(
    `SELECT ${words.since(`MIN(d.${next})`)} AS age FROM (SELECT s.workspace_id, s.run, s.${next} FROM sys_schedule s ${words.schedulesByTime} ` +
      "JOIN sys_workspace w ON w.workspace_id = s.workspace_id AND w.state = 'active' " +
      `WHERE s.name IN (${names.map(() => "?").join(", ")}) AND s.${next} <= ${onceIn(table, words.now)} ` +
      "AND s.gone_at IS NULL LIMIT 1000000000) d WHERE COALESCE((SELECT j.state FROM sys_job j " +
      `${words.byId} WHERE j.workspace_id = d.workspace_id AND j.id = d.run), 'failed') = 'failed'`,
    names,
  );
  return ageIn(rows[0]?.["age"]);
}

async function failedJobs(table: Table): Promise<number> {
  const { send, words } = table;
  const { rows } = await send(
    `SELECT COUNT(*) AS count FROM sys_workspace w JOIN sys_job j ${words.byWorkspace} ON j.workspace_id = w.workspace_id ` +
      `AND j.state = 'failed' AND j.at > ${onceIn(table, words.later)} WHERE w.state = 'active'`,
    [-day],
  );
  return Number(rows[0]?.["count"]);
}

/** Its last run has failed, or one before it has and the last one is not over. */
async function failing({ engine, send }: Table): Promise<FailingSchedule[]> {
  // MariaDB can begin with the few jobs that have failed only if it knows the name too. PostgreSQL finds the better way alone.
  const sameName = engine === "mariadb" ? " AND j.name = s.name" : "";
  const ask = async (where: string, since: string, latest: string, code: string) => {
    const { rows } = await send(
      `SELECT s.name, COUNT(*) AS count, MIN(${momentIn(engine, since)}) AS since, ` +
        `MAX(CONCAT(${momentIn(engine, latest)}, ' ', ${code})) AS latest FROM sys_schedule s ` +
        "JOIN sys_workspace w ON w.workspace_id = s.workspace_id AND w.state = 'active' " +
        `JOIN sys_job j ON j.workspace_id = s.workspace_id AND j.id = s.run${sameName} ` +
        `WHERE s.gone_at IS NULL AND ${where} GROUP BY s.name`,
      [],
    );
    return rows.map((row) => ({
      ...{ name: String(row["name"]), workspaces: Number(row["count"]), since: Number(row["since"]) },
      latest: String(row["latest"]), // The moment has 13 digits, so the latest one is the last by its text.
    }));
  };
  const found = [
    ...(await ask("j.state = 'failed'", "COALESCE(s.failed_since, j.at)", "j.at", "j.code")),
    ...(await ask(
      "s.failed_since IS NOT NULL AND j.state <> 'failed'",
      "s.failed_since",
      "s.failed_since",
      "s.failed_code",
    )),
  ];
  return [...Map.groupBy(found, ({ name }) => name)]
    .map(([name, parts]) => {
      const latest =
        parts
          .map((part) => part.latest)
          .toSorted()
          .at(-1) ?? "";
      return {
        ...{ name, code: latest.slice(latest.indexOf(" ") + 1), since: Math.min(...parts.map(({ since }) => since)) },
        workspaces: parts.reduce((sum, { workspaces }) => sum + workspaces, 0),
      };
    })
    .toSorted((one, other) => one.since - other.since || (one.name < other.name ? -1 : 1))
    .slice(0, mostNames)
    .map((one) => ({ ...one, since: new Date(one.since).toISOString() }));
}
