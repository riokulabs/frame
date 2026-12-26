// The jobs that have failed for good, for whoever looks after the app: which there are, and starting them again. It never reads
// the input of a job or who caused it.
import { randomBytes } from "node:crypto";
import { type Database, poolOf } from "../connect/connect.ts";
import { type Calls, fromDriver, inTransaction } from "../transaction/transaction.ts";
import { type Table, tableOf } from "./send.ts";

export interface FailedJob {
  readonly id: string;
  readonly name: string;
  readonly workspaceId: string;
  /** Why its last try failed. */
  readonly code: string | null;
  /** When it failed. */
  readonly since: string;
}
/** What a job does that has not failed. */
export type OpenState = "waiting" | "later" | "running" | "parked";

export interface FailedJobs {
  /** The newest first, 100 at most. `more`: there are others. */
  list(only?: {
    readonly name?: string | undefined;
    readonly workspaceId?: string | undefined;
  }): Promise<{ readonly jobs: readonly FailedJob[]; readonly more: boolean }>;
  /** Starts this one again. If it has not failed, nothing changes, and the answer is what it does. `undefined`: it is not there. */
  retry(id: string): Promise<"started" | OpenState | undefined>;
  /** Starts all of this name that had failed when this was called, and gives how many. */
  retryNamed(name: string): Promise<number>;
}

const [mostShown, mostAtOnce] = [100, 500];

export function failedJobsOf(database: Database): FailedJobs {
  const pool = poolOf(database);
  const { engine } = database;
  const inAll = <T>(kind: keyof Calls, run: (table: Table) => Promise<T>) =>
    inTransaction(engine, pool, kind, (query, work) => run(tableOf(engine, query, work)));
  return {
    list: (only = {}) => inAll("read", (table) => listFailed(table, only)),
    async retry(id) {
      const place = await inAll("read", (table) => placeOf(table, id));
      if (place === undefined) {
        return undefined;
      }
      const isStarted = await inAll("transaction", (table) =>
        startAgain(table, { workspaceId: place.workspaceId, id }),
      );
      // Another command, or a worker, can have been faster.
      return isStarted ? "started" : inAll("read", async (table) => (await placeOf(table, id))?.state);
    },
    async retryNamed(name) {
      const begun = performance.now();
      let started = 0;
      for (let count = mostAtOnce; count === mostAtOnce; started += count) {
        // One that fails again meanwhile is not started a second time, or this would never end.
        const since = Math.ceil(performance.now() - begun);
        count = await inAll("transaction", (table) => startSome(table, name, since));
      }
      return started;
    },
  };
}

async function listFailed(
  { send, words }: Table,
  { name, workspaceId }: Parameters<FailedJobs["list"]>[0] & object,
): Promise<{ jobs: FailedJob[]; more: boolean }> {
  const byName = name === undefined ? "" : " AND name = ?";
  const byWorkspace = workspaceId === undefined ? "" : " AND workspace_id = ?";
  const index = workspaceId === undefined ? words.byTime : words.byWorkspace;
  const { rows } = await send(
    `SELECT workspace_id, id, name, code, at FROM sys_job ${index} ` +
      `WHERE state = 'failed'${byWorkspace}${byName} ORDER BY at DESC, id DESC LIMIT ${mostShown + 1}`,
    [workspaceId, name].filter((value) => value !== undefined),
  );
  const jobs = rows.slice(0, mostShown).map((row) => ({
    ...{ id: String(row["id"]), name: String(row["name"]), workspaceId: String(row["workspace_id"]) },
    ...{ code: row["code"] === null ? null : String(row["code"]), since: String(fromDriver("datetime", row["at"])) },
  }));
  return { jobs, more: rows.length > mostShown };
}

/** By its ID alone, so it reads the whole table of open work, and locks nothing. */
async function placeOf({ send }: Table, id: string) {
  const { rows } = await send("SELECT workspace_id, state FROM sys_job WHERE id = ?", [id]);
  const [row] = rows;
  return row && { workspaceId: String(row["workspace_id"]), state: row["state"] as OpenState };
}

/** As if it were new: with all its tries, and as the beginning of a chain. Whoever caused it stays, and so does its ID. */
async function startAgain(
  { send, words }: Table,
  { workspaceId, id }: { readonly workspaceId: string; readonly id: string },
): Promise<boolean> {
  const { count } = await send(
    `UPDATE sys_job ${words.byId} SET state = 'waiting', at = ${words.now}, first_due = ${words.now}, try = 0, lost = 0, ` +
      "code = NULL, token = NULL, chain = NULL, request = ? WHERE workspace_id = ? AND id = ? AND state = 'failed'",
    [randomBytes(16).toString("hex"), workspaceId, id],
  );
  return count === 1;
}

async function startSome(table: Table, name: string, sinceMs: number): Promise<number> {
  const { send, words } = table;
  const { rows } = await send(
    `SELECT workspace_id, id FROM sys_job ${words.byTime} WHERE state = 'failed' AND at <= ${words.later} AND name = ? ` +
      `ORDER BY at LIMIT ${mostAtOnce} FOR UPDATE SKIP LOCKED`,
    [-sinceMs, name],
  );
  // One statement for each: every one is a beginning of its own, with a number of its own.
  for (const { workspace_id, id } of rows) {
    await startAgain(table, { workspaceId: String(workspace_id), id: String(id) });
  }
  return rows.length;
}
