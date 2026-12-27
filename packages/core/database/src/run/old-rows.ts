// Goes through the rows of a table that are older than a time, in every workspace, as the work of a night does (RFC 63).
import { type Database, type Engine, poolOf } from "../connect/connect.ts";
import { type Table, tableOf } from "../jobs/jobs.ts";
import { type Calls, inTransaction } from "../transaction/transaction.ts";

export interface Night {
  readonly run: <T>(kind: keyof Calls, work: (table: Table) => Promise<T>) => Promise<T>;
  /** By the clock of the database, and the same for the whole night. */
  readonly before: string;
}
export interface OldRow {
  readonly record: string;
  /** Only where the table has one. Otherwise the same as `record`. */
  readonly deletion: string;
  readonly at: string;
}
/** Its columns, by which an index begins with the workspace, the time and the ID. */
export interface OldRowSource {
  readonly table: string;
  readonly id: string;
  readonly time: string;
  readonly deletion?: string;
}

/** It looks into so many in one transaction that only reads. */
const mostWorkspaces = 100;

const asText = (engine: Engine, column: string) =>
  engine === "postgres" ? `(${column})::text` : `CAST(${column} AS char)`;
export const places = (count: number): string => Array.from({ length: count }, () => "?").join(", ");

/** `age` is such as "721 hours" or "400 days": what is older counts as old. */
export async function beginNight(
  database: Database,
  age: `${number} ${"hours" | "days"}`,
  signal: AbortSignal,
): Promise<Night> {
  const { engine } = database;
  const pool = poolOf(database);
  const run: Night["run"] = (kind, work) => {
    signal.throwIfAborted();
    return inTransaction(engine, pool, kind, (query, send) => work(tableOf(engine, query, send)));
  };
  const before = await run("read", async ({ send, words: { now } }) => {
    const limit =
      engine === "postgres"
        ? `${now} - interval '${age}'`
        : `${now} - INTERVAL ${age.replace("hours", "HOUR").replace("days", "DAY")}`;
    return String((await send(`SELECT ${asText(engine, limit)} AS moment`, [])).rows[0]?.["moment"]);
  });
  return { run, before };
}

/** Behind which row it goes on. Without one, at the beginning of the workspace. */
interface Position {
  readonly workspaceId: string;
  readonly last?: OldRow | undefined;
}
interface Page extends Pick<Position, "workspaceId"> {
  readonly rows: readonly OldRow[];
}

/**
 * The old rows of one workspace after another, by their time. It locks nothing, and never comes back to a row, also not to one
 * that is still there.
 */
export async function* pagesOf({ run, before }: Night, source: OldRowSource, most: number) {
  const { table: name, id, time, deletion = id } = source;
  const workspaceBehind = async ({ send, words: { byId } }: Table, last: string | undefined) => {
    const behind = last === undefined ? "" : "WHERE workspace_id > ?";
    const text = `SELECT workspace_id FROM ${name} ${byId} ${behind} ORDER BY workspace_id LIMIT 1`;
    const [row] = (await send(text, last === undefined ? [] : [last])).rows;
    return row && { workspaceId: String(row["workspace_id"]) };
  };
  const oldIn = async (table: Table, { workspaceId, last }: Position): Promise<OldRow[]> => {
    const behind = last === undefined ? "" : `AND ${time} >= ? AND (${time}, ${id}) > (?, ?) `;
    const { rows } = await table.send(
      `SELECT ${id} AS record, ${deletion} AS deletion, ${asText(table.engine, time)} AS moment FROM ${name} ` +
        `WHERE workspace_id = ? AND ${time} < ? ${behind}ORDER BY ${time}, ${id} LIMIT ?`,
      [workspaceId, before, ...(last === undefined ? [] : [last.at, last.at, last.record]), most],
    );
    return rows.map((row) => ({
      ...{ record: String(row["record"]), deletion: String(row["deletion"]), at: String(row["moment"]) },
    }));
  };
  let position = await run("read", (table) => workspaceBehind(table, undefined));
  while (position !== undefined) {
    const from: Position = position;
    const found = await run("read", async (table): Promise<{ page?: Page; next: Position | undefined }> => {
      let at: Position | undefined = from;
      // Most have nothing old, and a transaction for each would take longer than the questions.
      for (let count = 0; at !== undefined && count < mostWorkspaces; count += 1) {
        const { workspaceId }: Position = at;
        const rows = await oldIn(table, at);
        const next: Position | undefined =
          rows.length === most ? { workspaceId, last: rows.at(-1) } : await workspaceBehind(table, workspaceId);
        if (rows.length > 0) {
          return { page: { workspaceId, rows }, next };
        }
        at = next;
      }
      return { next: at };
    });
    if (found.page !== undefined) {
      yield found.page;
    }
    position = found.next;
  }
}
