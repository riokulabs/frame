// Moves the list of companies, the keys for tokens and the accounts to the control database, when an app that had one
// company gets many. Whoever is signed in stays so.
import { setTimeout as sleep } from "node:timers/promises";
import { safeText } from "@unpublished/contracts";
import type { Engine, Pool } from "../connect/connect.ts";
import { addForeignKey, quoted, type Table } from "../tables/tables.ts";
import { makeTokenKey } from "../tokens/tokens.ts";
import { makeTable, type Run, untilFree } from "./carry-out.ts";
import { type ControlFound, controlTables, hasOldRows, movedTables, triesTable } from "./control.ts";
import { processesIn } from "./fits.ts";
import { hasKey, namesOnServer, onServer, type Query } from "./journal.ts";
import { RunStopped } from "./lease.ts";

type Means = Pick<Run, "lease" | "engine" | "give" | "signal" | "waits">;
interface Both {
  /** With the records, and until the move with the list too. */
  readonly records: Pool;
  readonly control: Pool;
}

const inUse = (names: readonly string[]): RunStopped =>
  new RunStopped({
    code: "migration.still_in_use",
    message: "The app still runs with one workspace, and would go on to save accounts where nobody looks for them.",
    where: names.slice(0, 20).map((name) => ({ place: `process ${safeText(name)}` })),
    fix: "Stop every process of the app, and start this again. One that was killed counts for a minute more.",
  });

/**
 * Gives those that said nothing while this has watched them. After an outage of the database, every process is silent and
 * lives, so silent alone does not count as gone.
 */
export async function untilGone({ lease, engine, waits, signal }: Means): Promise<ReadonlySet<string>> {
  let watched: ReadonlySet<string> = new Set();
  for (;;) {
    const all = await lease.hold((query) => processesIn(query, engine));
    const living = all.filter(({ isSilent }) => !isSilent);
    if (living.length > 0) {
      throw inUse(living.map(({ name }) => name));
    }
    if (all.every(({ id }) => watched.has(id))) {
      return watched;
    }
    watched = new Set(all.map(({ id }) => id));
    await sleep(waits.silentMs, undefined, signal === undefined ? {} : { signal }).catch(() => {});
    signal?.throwIfAborted();
  }
}

/** Makes what is missing in the control database, and moves what still stands beside the records. */
export async function bringControl(
  means: Means,
  { records, control }: Both,
  { next, ...names }: ControlFound,
  watched: ReadonlySet<string>,
): Promise<void> {
  const { engine, give, waits, signal } = means;
  await onServer(control, engine, (query) => makeControl(query, engine, give));
  if (next === "move") {
    const attempt = () => moveRows({ records, control }, engine, names, watched);
    await untilFree(attempt, { name: "move-list" }, waits, signal);
  }
  await onServer(control, engine, async (query) => {
    if (next === "new") {
      await writeHome(query, engine, names, "done");
    } else {
      await query("UPDATE sys_directory_home SET move = 'done' WHERE move <> 'done'", []);
    }
    // Only now: before the move, it would stand beside the real ones.
    await makeTokenKey(query, engine);
  });
}

async function makeControl(query: Query, engine: Engine, give: Run["give"]): Promise<void> {
  const tables = controlTables(engine);
  for (const table of tables) {
    await makeTable(query, { engine, give, makesKey: false }, table);
  }
  for (const table of tables) {
    for (const key of table.keys.filter(({ kind }) => kind === "fk")) {
      if (!(await hasKey(query, engine, "fk", table.name, key.name))) {
        await query(addForeignKey(engine, table, key), []);
      }
    }
  }
}

/** Ends with its last statement, or is taken back: an error closes the connection, and the server forgets the rest. */
const within = <T>(pool: Pool, engine: Engine, begin: readonly string[], work: (query: Query) => Promise<T>) =>
  onServer(pool, engine, async (query, { breakOff }) => {
    try {
      for (const text of begin) {
        await query(text, []);
      }
      const result = await work(query);
      await query("COMMIT", []);
      return result;
    } catch (error) {
      breakOff();
      throw error;
    }
  });

/**
 * From here on nobody writes a row, not even a new one, and no process of the app says that it starts. MariaDB has no lock
 * of a whole table inside a transaction. At this level, reading all of it in the order of its key also locks each gap.
 */
function closing(engine: Engine): readonly string[] {
  const names = ["sys_process", ...movedTables(engine).map(({ name }) => name), triesTable];
  return engine === "postgres"
    ? ["SET lock_timeout = 1000", "BEGIN", `LOCK TABLE ${names.join(", ")} IN EXCLUSIVE MODE`]
    : [
        ...["SET SESSION innodb_lock_wait_timeout = 1", "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"],
        ...[
          "START TRANSACTION",
          ...names.map((name) => `SELECT count(*) FROM ${name} FORCE INDEX (PRIMARY) FOR UPDATE`),
        ],
      ];
}

/** The old rows are deleted only once the copy is saved. After a stop in between they still count, and are copied anew. */
const moveRows = (
  { records, control }: Both,
  engine: Engine,
  names: Pick<ControlFound, "control" | "records">,
  watched: ReadonlySet<string>,
): Promise<void> =>
  within(records, engine, closing(engine), async (query) => {
    const living = (await processesIn(query, engine)).filter(({ id, isSilent }) => !isSilent || !watched.has(id));
    if (living.length > 0) {
      throw inUse(living.map(({ name }) => name));
    }
    if (!(await hasOldRows(query, engine, await namesOnServer(query, engine)))) {
      return; // A run that lost its lease has done it.
    }
    const tables = movedTables(engine);
    const fromLast = tables.toReversed().map(({ name }) => name);
    await within(control, engine, ["BEGIN"], async (add) => {
      for (const name of fromLast) {
        await add(`DELETE FROM ${name}`, []);
      }
      for (const table of tables) {
        await copy(query, add, engine, table);
      }
      await writeHome(add, engine, names, "moving");
    });
    for (const name of [triesTable, ...fromLast]) {
      await query(`DELETE FROM ${name}`, []);
    }
  });

const pageSize = 500;

/** Every column as it stands, in pages by the primary key. */
async function copy(from: Query, to: Query, engine: Engine, { name, columns, keys }: Table): Promise<void> {
  const quote = (one: string) => quoted(engine, one);
  const all = columns.map((column) => column.name);
  const primary = keys.find(({ kind }) => kind === "pk")?.columns ?? [];
  const [order, listed] = [primary.map(quote).join(", "), all.map(quote).join(", ")];
  const after = ` WHERE (${order}) > (${marks(engine, primary.length, 1)})`;
  let last: Readonly<Record<string, unknown>> | undefined;
  do {
    const { rows } = await from(
      `SELECT ${listed} FROM ${name}${last === undefined ? "" : after} ORDER BY ${order} LIMIT ${pageSize}`,
      last === undefined ? [] : primary.map((column) => last?.[column]),
    );
    if (rows.length > 0) {
      const values = rows.map((_, at) => `(${marks(engine, all.length, at * all.length + 1)})`).join(", ");
      await to(
        `INSERT INTO ${name} (${listed}) VALUES ${values}`,
        rows.flatMap((row) => all.map((column) => row[column])),
      );
    }
    last = rows.length < pageSize ? undefined : rows.at(-1);
  } while (last !== undefined);
}

const marks = (engine: Engine, count: number, first: number): string =>
  Array.from({ length: count }, (_, at) => (engine === "postgres" ? `$${first + at}` : "?")).join(", ");

async function writeHome(
  query: Query,
  engine: Engine,
  { control, records }: Pick<ControlFound, "control" | "records">,
  move: "moving" | "done",
): Promise<void> {
  await query("DELETE FROM sys_directory_home", []);
  await query(`INSERT INTO sys_directory_home (one, directory, shared, move) VALUES (1, ${marks(engine, 3, 1)})`, [
    ...[control, records, move],
  ]);
}
