// Empties the trash for good, 30 days after a deletion, and forgets who made which record with an ID of their own (RFC 25
// rules 44 and 45, RFC 63).
import { type Database, poolOf } from "../connect/connect.ts";
import { type Table, tableOf } from "../jobs/jobs.ts";
import { type Calls, inTransaction } from "../transaction/transaction.ts";
import { isAway } from "./is-away.ts";

/**
 * Nobody can restore a record after 30 days. One hour more, for a server whose clock is late. So nobody ever sees a deletion of
 * which a part is gone already.
 */
const keptHours = 30 * 24 + 1;
/** So many rows change in one transaction. A record has two: in the trash, and the one that keeps its ID. */
const mostRows = 1_000;
const mostRecords = mostRows / 2;
/** It looks into so many in one transaction that only reads. */
const mostWorkspaces = 100;

type Run = <T>(kind: keyof Calls, work: (table: Table) => Promise<T>) => Promise<T>;
interface Night {
  readonly run: Run;
  /** By the clock of the database, and the same for the whole night. */
  readonly before: string;
}
interface OldRow {
  readonly record: string;
  /** Of `sys_trash` alone. */
  readonly deletion: string;
  readonly at: string;
}

/** What several servers do at once, they share. Nobody waits for what somebody is restoring, and no failure stops the rest. */
export async function emptyOldTrash(database: Database, signal: AbortSignal): Promise<void> {
  const { engine } = database;
  const pool = poolOf(database);
  const run: Run = (kind, work) => {
    signal.throwIfAborted();
    return inTransaction(engine, pool, kind, (query, send) => work(tableOf(engine, query, send)));
  };
  const before = await run("read", async (table) => {
    const { now } = table.words;
    const limit =
      engine === "postgres" ? `${now} - interval '${keptHours} hours'` : `${now} - INTERVAL ${keptHours} HOUR`;
    return String((await table.send(`SELECT ${asText(table, limit)} AS moment`, [])).rows[0]?.["moment"]);
  });
  const night: Night = { run, before };
  const failures: unknown[] = [];
  const goOn = async (work: () => Promise<void>, instead = async () => {}) => {
    try {
      await work();
    } catch (error) {
      if (signal.aborted || isAway(error)) {
        throw error;
      }
      failures.push(error);
      await instead();
    }
  };

  for await (const { workspaceId, rows } of pagesOf(night, "sys_trash", "deletion", mostRecords)) {
    const deletions = [...new Set(rows.map(({ deletion }) => deletion))];
    for (const some of await packed(night, workspaceId, deletions)) {
      await goOn(
        () => removeDeletions(night, workspaceId, some),
        // One of them failed. Each by itself, so that it stops none of the others.
        async () => {
          for (const one of some.length > 1 ? some : []) {
            await goOn(() => removeDeletions(night, workspaceId, [one]));
          }
        },
      );
    }
  }
  for await (const { workspaceId, rows } of pagesOf(night, "sys_made", "record", mostRows)) {
    await goOn(() => forgetMakers(night, workspaceId, rows));
  }
  if (failures.length > 0) {
    throw failures[0];
  }
}

const asText = ({ engine }: Table, column: string) =>
  engine === "postgres" ? `(${column})::text` : `CAST(${column} AS char)`;
const places = (count: number) => Array.from({ length: count }, () => "?").join(", ");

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
async function* pagesOf({ run, before }: Night, name: "sys_trash" | "sys_made", deletion: string, most: number) {
  const workspaceBehind = async ({ send, words: { byId } }: Table, last: string | undefined) => {
    const behind = last === undefined ? "" : "WHERE workspace_id > ?";
    const text = `SELECT workspace_id FROM ${name} ${byId} ${behind} ORDER BY workspace_id LIMIT 1`;
    const [row] = (await send(text, last === undefined ? [] : [last])).rows;
    return row && { workspaceId: String(row["workspace_id"]) };
  };
  const oldIn = async (table: Table, { workspaceId, last }: Position): Promise<OldRow[]> => {
    const behind = last === undefined ? "" : "AND at >= ? AND (at, record) > (?, ?) ";
    const { rows } = await table.send(
      `SELECT record, ${deletion} AS deletion, ${asText(table, "at")} AS moment FROM ${name} ` +
        `WHERE workspace_id = ? AND at < ? ${behind}ORDER BY at, record LIMIT ?`,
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

/** Groups of whole deletions, each with as many records as one transaction can take. */
async function packed({ run }: Night, workspaceId: string, deletions: readonly string[]): Promise<string[][]> {
  const { rows } = await run("read", ({ send }) =>
    send(
      `SELECT deletion, COUNT(*) AS records FROM sys_trash WHERE workspace_id = ? AND deletion IN (${places(deletions.length)}) ` +
        "GROUP BY deletion",
      [workspaceId, ...deletions],
    ),
  );
  const packs: string[][] = [];
  let room = 0;
  for (const row of rows) {
    const records = Number(row["records"]);
    if (records > room || packs.length === 0) {
      packs.push([]);
      room = mostRecords;
    }
    packs.at(-1)?.push(String(row["deletion"]));
    room -= records;
  }
  return packs;
}

/** First their links, in as many transactions as they need, and then all records of each at once. */
async function removeDeletions({ run, before }: Night, workspaceId: string, deletions: readonly string[]) {
  let isMore = true;
  while (isMore) {
    isMore = await run("transaction", async (table) => {
      const free = await freeOf(table, workspaceId, deletions, before);
      if (free.length === 0) {
        return false;
      }
      const ofThese = [...new Set(free.map(({ deletion }) => deletion))];
      if ((await removeLinks(table, workspaceId, ofThese)) > 0) {
        return true;
      }
      const { send, words, engine } = table;
      const records = free.map(({ record }) => record);
      const where = `WHERE workspace_id = ? AND record IN (${places(records.length)}) AND deletion IN (${places(ofThese.length)})`;
      const from = engine === "postgres" ? "FROM sys_trash" : `sys_trash FROM sys_trash ${words.byId}`;
      await send(`DELETE ${from} ${where}`, [workspaceId, ...records, ...ofThese]);
      // The row stays, so nobody gets this ID again.
      await send(
        `UPDATE sys_record ${words.byId} SET state = 'gone' WHERE workspace_id = ? AND id IN (${places(records.length)})`,
        [workspaceId, ...records],
      );
      return false;
    });
  }
}

/**
 * The records of those deletions of which nobody holds any. Restoring locks the same rows first, and the records of a deletion
 * can come back in parts. So what was read before the lock does not count: a record can be back by now, or deleted once more.
 */
async function freeOf(
  { send, words: { byId } }: Table,
  workspaceId: string,
  deletions: readonly string[],
  before: string,
): Promise<readonly Pick<OldRow, "record" | "deletion">[]> {
  const read = async () => {
    const { rows } = await send(
      `SELECT record, deletion FROM sys_trash WHERE workspace_id = ? AND deletion IN (${places(deletions.length)}) AND at < ?`,
      [workspaceId, ...deletions, before],
    );
    return rows.map((row) => ({ record: String(row["record"]), deletion: String(row["deletion"]) }));
  };
  const seen = await read();
  if (seen.length === 0) {
    return [];
  }
  const { rows } = await send(
    `SELECT id FROM sys_record ${byId} WHERE workspace_id = ? AND id IN (${places(seen.length)}) ORDER BY id FOR UPDATE SKIP LOCKED`,
    [workspaceId, ...seen.map(({ record }) => record)],
  );
  const locked = new Set(rows.map((row) => String(row["id"])));
  const held = new Set(seen.filter(({ record }) => !locked.has(record)).map(({ deletion }) => deletion));
  return (await read()).filter(({ record, deletion }) => !held.has(deletion) && locked.has(record));
}

/** Gives how many are gone. */
async function removeLinks(
  { engine, send, words: { byId } }: Table,
  workspaceId: string,
  deletions: readonly string[],
) {
  const some = (columns: string) =>
    `SELECT ${columns} FROM sys_trash_link ${byId} WHERE workspace_id = ? AND deletion IN (${places(deletions.length)}) ` +
    `LIMIT ${mostRows}`;
  const text =
    engine === "postgres"
      ? `DELETE FROM sys_trash_link WHERE ctid IN (${some("ctid")}) AND workspace_id = ?`
      : `DELETE l FROM (${some("deletion, target, record, field")}) AS o STRAIGHT_JOIN sys_trash_link AS l ${byId} ` +
        "ON l.workspace_id = ? AND l.deletion = o.deletion AND l.target = o.target AND l.record = o.record AND l.field = o.field";
  return (await send(text, [workspaceId, ...deletions, workspaceId])).count;
}

/** After 30 days, a new record that is sent twice is not known again. Its ID stays taken. */
async function forgetMakers({ run, before }: Night, workspaceId: string, old: readonly OldRow[]): Promise<void> {
  await run("transaction", async ({ engine, send, words: { byId } }) => {
    const { rows } = await send(
      `SELECT record FROM sys_made ${byId} WHERE workspace_id = ? AND record IN (${places(old.length)}) AND at < ? ` +
        "FOR UPDATE SKIP LOCKED",
      [workspaceId, ...old.map(({ record }) => record), before],
    );
    if (rows.length > 0) {
      const from = engine === "postgres" ? "FROM sys_made" : `sys_made FROM sys_made ${byId}`;
      const records = rows.map((row) => String(row["record"]));
      await send(`DELETE ${from} WHERE workspace_id = ? AND record IN (${places(records.length)})`, [
        workspaceId,
        ...records,
      ]);
    }
  });
}
