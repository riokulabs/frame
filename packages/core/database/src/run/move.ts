// Moves the list of companies, the keys for tokens and the accounts to the control database, when an app that had one
// company gets many. Whoever is signed in stays so.
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { safeText } from "@unpublished/contracts";
import type { Engine, Pool } from "../connect/connect.ts";
import { addForeignKey, quoted, type Table } from "../tables/tables.ts";
import { makeTokenKey } from "../tokens/tokens.ts";
import { makeTable, type Run, untilFree } from "./carry-out.ts";
import {
  type ControlFound,
  controlTables,
  type Home,
  homeIn,
  homeTable,
  lateTables,
  movedBefore,
  movedTables,
  ofOtherApp,
  triesTable,
} from "./control.ts";
import { processesIn } from "./fits.ts";
import { endForm } from "./form.ts";
import { formTables, hasKey, makeJournal, onServer, type Query } from "./journal.ts";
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

type Names = Pick<ControlFound, "control" | "records">;

/**
 * Two apps can name one control database by mistake, and each has a lease of its own. So whoever writes there first writes
 * whose it is, and the row stays locked until that is saved. Throws in the other app. Each transaction that writes there
 * begins with this.
 */
async function claim(query: Query, engine: Engine, names: Names): Promise<Home> {
  await addHome(query, engine, { ...names, move: "moving", mark: randomBytes(16).toString("hex") });
  const home = await homeIn(query, " FOR UPDATE");
  if (home === undefined) {
    throw new Error("The control database does not keep to whom it belongs.");
  }
  const other = ofOtherApp(home, names.control, names.records);
  if (other !== undefined) {
    throw new RunStopped(other);
  }
  return home;
}

/** Only if there is no row yet. One that is there is never replaced. */
async function addHome(query: Query, engine: Engine, home: Names & Pick<Home, "move" | "mark">): Promise<void> {
  const onSame = { postgres: "ON CONFLICT (one) DO NOTHING", mariadb: "ON DUPLICATE KEY UPDATE one = one" };
  await query(
    `INSERT INTO ${homeTable} (one, directory, shared, move, mark) VALUES (1, ${marks(engine, 4, 1)}) ${onSame[engine]}`,
    [home.control, home.records, home.move, home.mark],
  );
}

const beginControl: Readonly<Record<Engine, readonly string[]>> = {
  postgres: ["SET lock_timeout = 1000", "BEGIN"],
  mariadb: ["SET SESSION innodb_lock_wait_timeout = 1", "BEGIN"],
};

/** Before the first migration. From then on, another app is refused that names the same control database. */
export async function claimControl(
  { engine, waits, signal }: Means,
  control: Pool,
  { next: _, ...names }: ControlFound,
  own?: number,
): Promise<void> {
  // Without rights: until it is known whose tables they are, the account of this app gets none.
  await onServer(control, engine, async (query) => {
    await makeJournal(query, engine, formTables(engine), own);
    await makeControl(query, engine, async () => {});
  });
  const attempt = async () => {
    await within(control, engine, beginControl[engine], (query) => claim(query, engine, names));
  };
  await untilFree(attempt, { name: "claim-control" }, waits, signal);
}

/** Moves what still stands beside the records, and gives the account of the app its rights in the control database. */
export async function bringControl(
  { lease, engine, give, waits, signal }: Means,
  { records, control }: Both,
  { next, ...names }: ControlFound,
  watched: ReadonlySet<string>,
  own?: number,
): Promise<void> {
  await onServer(control, engine, (query) =>
    give(
      query,
      [...formTables(engine), ...controlTables(engine)].map(({ name }) => name),
    ),
  );
  if (next === "move" || next === "new") {
    const attempt = () => moveRows({ records, control }, engine, names, watched);
    await untilFree(attempt, { name: "move-list" }, waits, signal);
  }
  const inControl = <T>(work: (query: Query, home: Home) => Promise<T>) =>
    untilFree(
      () =>
        within(control, engine, beginControl[engine], async (query) => work(query, await claim(query, engine, names))),
      { name: "finish-control" },
      waits,
      signal,
    );
  // From a server that was frozen during the move.
  await lease.hold(async (query) => {
    for (const name of lateTables) {
      await query(`DELETE FROM ${name}`, []);
    }
  });
  await inControl(async (query, home) => {
    if (home.move !== "done") {
      await writeHome(query, engine, names, "done");
    }
    // Only now: before the move, it would stand beside the real ones.
    await makeTokenKey(query, engine);
    await endForm(query, own);
  });
}

/** What points to others goes first. */
async function empty(query: Query, engine: Engine): Promise<void> {
  for (const name of [
    triesTable,
    ...movedTables(engine)
      .map((table) => table.name)
      .toReversed(),
  ]) {
    await query(`DELETE FROM ${name}`, []);
  }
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
  // The links first, as a sign-up does: it uses its link and then makes a user. Otherwise each could wait for the other.
  const names = [...new Set(["sys_process", ...lateTables, ...movedTables(engine).map(({ name }) => name)])];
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

/**
 * The old rows are deleted only once the copy is saved. After a stop in between they still count, and are copied anew. A new
 * app has none, and goes the same way: a try that was interrupted can have left a whole copy in the control database, and
 * its accounts and passwords must not become those of the new app. Every run that moves waits at the same locks, and the
 * first one leaves the row that says where the list went.
 */
const moveRows = (
  { records, control }: Both,
  engine: Engine,
  names: Names,
  watched: ReadonlySet<string>,
): Promise<void> =>
  within(records, engine, closing(engine), async (query) => {
    const living = (await processesIn(query, engine)).filter(({ id, isSilent }) => !isSilent || !watched.has(id));
    if (living.length > 0) {
      throw inUse(living.map(({ name }) => name));
    }
    if ((await homeIn(query)) !== undefined) {
      // Another run has done it while this one stood still. What is left here came late, and the copy there is the only one.
      return;
    }
    const tables = movedTables(engine);
    const mark = await within(control, engine, beginControl[engine], async (add) => {
      const home = await claim(add, engine, names);
      if (home.move === "done") {
        throw new RunStopped(movedBefore);
      }
      await empty(add, engine);
      for (const table of tables) {
        await copy(query, add, engine, table);
      }
      await writeHome(add, engine, names, "moving");
      return home.mark;
    });
    await empty(query, engine);
    await addHome(query, engine, { ...names, move: "done", mark });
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

/** Behind `claim`, in the same transaction. */
async function writeHome(
  query: Query,
  engine: Engine,
  { control, records }: Names,
  move: "moving" | "done",
): Promise<void> {
  const [one, two, three] = engine === "postgres" ? ["$1", "$2", "$3"] : ["?", "?", "?"];
  await query(`UPDATE ${homeTable} SET directory = ${one}, shared = ${two}, move = ${three}`, [
    ...[control, records, move],
  ]);
}
