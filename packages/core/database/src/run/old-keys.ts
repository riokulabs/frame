// Deletes the repeat keys that nobody can use any more, with the answers that were saved with them (RFC 63).
import { type Database, poolOf } from "../connect/connect.ts";
import { type Table, tableOf } from "../jobs/jobs.ts";
import { type Calls, inTransaction } from "../transaction/transaction.ts";

/**
 * A key counts for 48 hours from the time when a request came. One hour more, because that request may still be waiting,
 * or its server has a clock that is late: without its key it would run a second time.
 */
const keptHours = 49;
const mostAtOnce = 1000;
/** So many in one statement. PostgreSQL takes much longer to plan a long list. */
const portion = 25;
/** The key of a job is its ID, alone or before a colon. */
const jobKey = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?::|$)/;

interface OldKey {
  readonly workspaceId: string;
  readonly caller: string;
  readonly action: string;
  readonly key: string;
  readonly savedAt: string;
}
/** Behind which key it goes on. Without one, at the beginning of the workspace. */
interface Position {
  readonly workspaceId: string;
  readonly last?: OldKey;
}

/** What several servers do at once, they share. Nobody waits for a key that a request is just saving. */
export async function deleteOldKeys(database: Database, signal: AbortSignal): Promise<void> {
  const { engine } = database;
  const pool = poolOf(database);
  const run = <T>(kind: keyof Calls, work: (table: Table) => Promise<T>): Promise<T> => {
    signal.throwIfAborted();
    return inTransaction(engine, pool, kind, (query, send) => work(tableOf(engine, query, send)));
  };
  const asText = (column: string) => (engine === "postgres" ? `(${column})::text` : `CAST(${column} AS char)`);

  /** By the clock of the database, and the same for the whole night. */
  const before = await run("read", async ({ send, words: { now } }) => {
    const limit =
      engine === "postgres" ? `${now} - interval '${keptHours} hours'` : `${now} - INTERVAL ${keptHours} HOUR`;
    return String((await send(`SELECT ${asText(limit)} AS moment`, [])).rows[0]?.["moment"]);
  });

  const workspaceBehind = ({ send, words: { byId } }: Table, workspaceId: string | undefined) =>
    send(
      `SELECT workspace_id FROM sys_request_key ${byId} ${workspaceId === undefined ? "" : "WHERE workspace_id > ?"} ` +
        "ORDER BY workspace_id LIMIT 1",
      workspaceId === undefined ? [] : [workspaceId],
    ).then(({ rows }) => (rows[0] === undefined ? undefined : { workspaceId: String(rows[0]["workspace_id"]) }));

  const oldIn = async ({ send }: Table, { workspaceId, last }: Position, most: number): Promise<OldKey[]> => {
    const behind = last === undefined ? "" : "AND saved_at >= ? AND (saved_at, caller, action, key_) > (?, ?, ?, ?) ";
    const from = last === undefined ? [] : [last.savedAt, last.savedAt, last.caller, last.action, last.key];
    const name = engine === "postgres" ? '"key"' : "`key`";
    const { rows } = await send(
      `SELECT caller, action, ${name} AS name, ${asText("saved_at")} AS saved FROM sys_request_key ` +
        `WHERE workspace_id = ? AND saved_at < ? ${behind.replace("key_", name)}` +
        `ORDER BY saved_at, caller, action, ${name} LIMIT ?`,
      [workspaceId, before, ...from, most],
    );
    return rows.map((row) => ({
      ...{ workspaceId, caller: String(row["caller"]), action: String(row["action"]) },
      ...{ key: String(row["name"]), savedAt: String(row["saved"]) },
    }));
  };

  /** Goes from workspace to workspace until it has enough. It locks nothing. */
  const find = async (from: Position | undefined): Promise<{ keys: OldKey[]; next: Position | undefined }> => {
    const keys: OldKey[] = [];
    let position = from ?? (await run("read", (table) => workspaceBehind(table, undefined)));
    while (position !== undefined && keys.length < mostAtOnce) {
      const at: Position = position;
      const most = mostAtOnce - keys.length;
      const found = await run("read", (table) => oldIn(table, at, most));
      keys.push(...found);
      const last = found.at(-1);
      position =
        found.length === most && last !== undefined
          ? { workspaceId: at.workspaceId, last }
          : await run("read", (table) => workspaceBehind(table, at.workspaceId));
    }
    return { keys, next: position };
  };

  let position: Position | undefined;
  do {
    const { keys, next } = await find(position);
    if (keys.length > 0) {
      await run("transaction", (table) => deleteThese(table, keys, before));
    }
    position = next;
  } while (position !== undefined);
}

async function deleteThese(table: Table, keys: readonly OldKey[], before: string): Promise<void> {
  const kept = await keptJobs(table, keys);
  const old = keys.filter(({ workspaceId, key }) => !kept.has(`${workspaceId} ${jobKey.exec(key)?.[1]}`));
  const { send, words } = table;
  const name = words.byId === "" ? '"key"' : "`key`";
  for (let from = 0; from < old.length; from += portion) {
    const some = old.slice(from, from + portion);
    // The time again: a request can have put a new row in the place of the old one since it was found.
    const { rows } = await send(
      `SELECT workspace_id, caller, action, ${name} AS name FROM sys_request_key ${words.byId} ` +
        `WHERE (${these(some.length, name)}) AND saved_at < ? FOR UPDATE SKIP LOCKED`,
      [...some.flatMap(({ workspaceId, caller, action, key }) => [workspaceId, caller, action, key]), before],
    );
    if (rows.length > 0) {
      await send(
        `DELETE FROM sys_request_key WHERE ${these(rows.length, name)}`,
        rows.flatMap((row) => [row["workspace_id"], row["caller"], row["action"], row["name"]].map(String)),
      );
    }
  }
}

const these = (count: number, name: string) =>
  Array.from({ length: count }, () => `(workspace_id = ? AND caller = ? AND action = ? AND ${name} = ?)`).join(" OR ");

/** Their keys stay as long as they do: otherwise a job that is started again by hand could do its work twice. */
async function keptJobs({ send, words }: Table, keys: readonly OldKey[]): Promise<ReadonlySet<string>> {
  const ids = keys.flatMap(({ workspaceId, key }) => {
    const id = jobKey.exec(key)?.[1];
    return id === undefined ? [] : [[workspaceId, id]];
  });
  const kept = new Set<string>();
  for (let from = 0; from < ids.length; from += portion) {
    const some = ids.slice(from, from + portion);
    const { rows } = await send(
      `SELECT workspace_id, id FROM sys_job ${words.byId} ` +
        `WHERE ${some.map(() => "(workspace_id = ? AND id = ?)").join(" OR ")}`,
      some.flat(),
    );
    for (const { workspace_id, id } of rows) {
      kept.add(`${workspace_id} ${id}`);
    }
  }
  return kept;
}
