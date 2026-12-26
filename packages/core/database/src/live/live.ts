// What was saved in several companies since a moment, for those who listen to changes (RFC 68 rules 14 to 19).
import { type Database, type Engine, type Pool, poolOf } from "../connect/connect.ts";
import { type Table, tableOf } from "../jobs/jobs.ts";
import { changesByCommit, quoted } from "../tables/tables.ts";
import { fromDriver, inTransaction } from "../transaction/transaction.ts";

const mostAtOnce = 1000;
/** So many companies in one statement at least, once much was saved. */
const fewCompanies = 10;
/**
 * A change has the time at which its action began, and its commit gets an ID some seconds later. That time only picks the
 * months in which the server looks, so an hour of room costs nothing.
 */
const roomMs = 3_600_000;
const dayMs = 24 * roomMs;

export interface ChangesAsked {
  /** Each names a company once. */
  readonly workspaceIds: readonly string[];
  /** The time in the ID of the commit. */
  readonly since: Date;
  readonly now: Date;
}
/** Without a value, and never given to anybody who may not read the record. */
export interface SavedChange {
  readonly workspaceId: string;
  /** Such as `app.col_invoice`. */
  readonly collection: string;
  readonly record: string;
  /** The one that came out. No other change of this record has it. */
  readonly version: number;
  readonly kind: "create" | "update" | "delete" | "restore";
  /** Such as `app.fld_total`. None for a deleted record. */
  readonly fields: readonly string[];
  readonly commit: string;
  /** When its commit got its ID, in milliseconds since 1970. */
  readonly savedAt: number;
}

/**
 * Over the connection beside the pool, so no request waits for it. A session belongs to one company, and nobody else asks
 * for several, so this question stands here.
 */
export async function changesSince(
  database: Database,
  asked: ChangesAsked,
  signal: AbortSignal,
): Promise<SavedChange[]> {
  if (asked.workspaceIds.length === 0) {
    return [];
  }
  const { engine } = database;
  const pool = poolOf(database);
  const beside: Pool = { use: (run) => pool.useBeside(run, signal), close: async () => {} };
  return inTransaction(engine, beside, "read", (query, work) => allOf(tableOf(engine, query, work), asked), { signal });
}

/**
 * First all companies in one statement: mostly that is enough. MariaDB sorts everything that it finds for each statement,
 * so if there is more, only some companies stand in each one.
 */
async function allOf(table: Table, asked: ChangesAsked): Promise<SavedChange[]> {
  const { workspaceIds } = asked;
  const all: SavedChange[] = [];
  const first = await pageOf(table, asked);
  // The last company of a full page can have more, and those that are not in it too.
  const last = first.length === mostAtOnce ? first.at(-1)?.workspaceId : undefined;
  all.push(...first.filter(({ workspaceId }) => workspaceId !== last));
  if (last === undefined) {
    return all;
  }
  const done = new Set(all.map(({ workspaceId }) => workspaceId));
  const left = workspaceIds.filter((id) => !done.has(id));
  const size = Math.max(fewCompanies, Math.ceil(workspaceIds.length / fewCompanies));
  for (let from = 0; from < left.length; from += size) {
    const some = { ...asked, workspaceIds: left.slice(from, from + size) };
    let page: readonly SavedChange[];
    let behind: SavedChange | undefined;
    do {
      page = await pageOf(table, some, behind);
      all.push(...page);
      behind = page.at(-1);
    } while (page.length === mostAtOnce);
  }
  return all;
}

async function pageOf(
  { engine, send }: Table,
  { workspaceIds, since, now }: ChangesAsked,
  last?: SavedChange,
): Promise<readonly SavedChange[]> {
  const commit = quoted(engine, "commit");
  const index = engine === "mariadb" ? `FORCE INDEX (${quoted(engine, changesByCommit.name)})` : "";
  const behind = last === undefined ? "" : `AND (workspace_id, ${commit}, record, version) > (?, ?, ?, ?) `;
  const { rows } = await send(
    `SELECT workspace_id, ${commit} AS saved_by, record, version, collection, kind, fields FROM sys_change ${index} ` +
      `WHERE workspace_id IN (${workspaceIds.map(() => "?").join(", ")}) AND ${commit} >= ? AND at >= ? AND at < ? ` +
      `${behind}ORDER BY workspace_id, ${commit}, record, version LIMIT ${mostAtOnce}`,
    [
      ...workspaceIds,
      firstIdAt(since),
      textOf(engine, since.getTime() - roomMs),
      textOf(engine, now.getTime() + dayMs),
      ...(last === undefined ? [] : [last.workspaceId, last.commit, last.record, last.version]),
    ],
  );
  return rows.map((row) => {
    const id = String(row["saved_by"]);
    return {
      ...{ workspaceId: String(row["workspace_id"]), commit: id, savedAt: timeIn(id) },
      ...{ record: String(row["record"]), version: Number(row["version"]), collection: String(row["collection"]) },
      ...{ kind: String(row["kind"]) as SavedChange["kind"] },
      fields: Object.keys(Object(fromDriver("json", row["fields"]))),
    };
  });
}

const textOf = (engine: Engine, moment: number) => {
  const text = new Date(moment).toISOString();
  return engine === "postgres" ? text : text.replace("T", " ").replace("Z", "");
};
/** No ID that was made at this time or later stands before it. */
function firstIdAt(moment: Date): string {
  const time = moment.getTime().toString(16).padStart(12, "0");
  return `${time.slice(0, 8)}-${time.slice(8)}-7000-8000-000000000000`;
}
const timeIn = (id: string) => Number.parseInt(id.replace("-", "").slice(0, 12), 16);
