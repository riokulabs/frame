// Running a migration (RFC 19). This is what the rest of the package uses.
import { randomBytes } from "node:crypto";
import { type DatabaseOptions, type Engine, openPool } from "../connect/connect.ts";
import {
  checkGiven,
  type History,
  type Migration,
  type MigrationProblem,
  type Outcome,
  storedNames,
} from "../plan/plan.ts";
import { addForeignKey, createIndex, createStatements, quoted, type Table, tablesOf } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import {
  finishLine,
  hasKey,
  type Line,
  makeJournal,
  namesOnServer,
  onServer,
  type Query,
  readJournal,
  writeLines,
} from "./journal.ts";
import { type Lease, RunStopped, takeLease } from "./lease.ts";

export { announce, fits, withdraw } from "./fits.ts";
export { type Fill, type Step, type Steps, stepsOf } from "./steps.ts";

export interface RunOptions {
  /** With the account that may change tables. */
  readonly database: Omit<DatabaseOptions, "keyOf" | "max" | "signal">;
  readonly history: History;
}
export interface RunResult {
  readonly done: readonly string[]; // the names of the files
}

type Finished = History["finished"];
const closeMs = 5000;

/**
 * Brings an empty database to the last finished migration. A run that was killed goes on where it stopped (rules 20 and
 * 61). Throws a `DatabaseError` when the server cannot be used, and then it can be started again.
 */
export async function expand({ database, history }: RunOptions): Promise<Outcome<RunResult>> {
  const { engine } = database;
  const given = checkGiven(history);
  if (!given.ok) {
    return given;
  }
  const { finished } = given.history;
  if (finished.length === 0) {
    return { ok: true, done: [] };
  }
  const pool = await openPool({ ...database, max: 2 });
  try {
    // Before anything is written: this can be the database of another app.
    await onServer(pool, engine, async (query) => {
      if ((await namesOnServer(query, engine)).has("sys_migration")) {
        refuseUnknown(await readJournal(query), finished);
      }
    });
    await onServer(pool, engine, async (query) => {
      await tryTables(query, engine);
      await makeJournal(query, engine);
    });
    const lease = await takeLease(pool, engine);
    try {
      return await expandWith(lease, engine, finished);
    } finally {
      await lease.giveBack();
    }
  } catch (error) {
    if (error instanceof RunStopped) {
      return { ok: false, problems: [error.problem] };
    }
    throw error;
  } finally {
    await pool.close(AbortSignal.timeout(closeMs));
  }
}

const stop = (problem: MigrationProblem) => new RunStopped(problem);
const hashOf = ({ hash }: Migration) => hash ?? "";

/** Rule 27, for a hash in the journal that no file has. */
function refuseUnknown(lines: readonly Line[], finished: Finished): void {
  const known = new Set(finished.map(({ migration }) => hashOf(migration)));
  if (lines.some(({ migration }) => !known.has(migration))) {
    throw stop({
      code: "migration.changed",
      message: "This database has a migration that is not among the files of the app.",
      where: [{ file: "migrations" }],
      fix: "Check that this is the database of this app. If it is, bring the file back from Git.",
    });
  }
}

const newName = () => `sys_try_${randomBytes(5).toString("hex")}`;

/** Finds out if the account may change tables (rule 15). A table that is there is never touched. */
export async function tryTables(query: Query, engine: Engine, nameOf: () => string = newName): Promise<void> {
  const names = await namesOnServer(query, engine);
  let name = nameOf();
  while (names.has(name)) {
    name = nameOf();
  }
  const table = quoted(engine, name);
  try {
    await query(`CREATE TABLE ${table} (a int NOT NULL)`, []);
    await query(`CREATE INDEX ${quoted(engine, `${name}_ix`)} ON ${table} (a)`, []);
    await query(`ALTER TABLE ${table} ADD COLUMN b int`, []);
    await query(`DROP TABLE ${table}`, []);
  } catch (error) {
    if (!(error instanceof DatabaseError) || error.code !== "database.failed") {
      throw error;
    }
    throw stop({
      code: "migration.not_allowed",
      message: "This account may not make, change and drop tables in this database.",
      where: [],
      fix: "Use an account that may change tables.",
    });
  }
}

async function expandWith(lease: Lease, engine: Engine, finished: Finished): Promise<Outcome<RunResult>> {
  const [lines, names] = await lease.hold(async (query) => [
    await readJournal(query),
    await namesOnServer(query, engine),
  ]);
  refuseUnknown(lines, finished);
  const expanded = new Set(lines.filter(({ part, step }) => part === "expand" && step === "end").map(hashIn));
  if (expanded.size > 0) {
    const later = finished.filter(({ migration }) => !expanded.has(hashOf(migration)));
    return later.length > 0 ? tooEarlyFor(later) : { ok: true, done: [] };
  }
  // A first run that stopped goes on with the model that it began with, also when there are more files now (rule 61).
  const begun = lines.find(({ part, step }) => part === "expand" && step === "begin");
  const at = begun === undefined ? -1 : finished.findIndex(({ migration }) => hashOf(migration) === begun.migration);
  const past = begun === undefined ? finished : finished.slice(0, at + 1);
  await createAll({ lease, engine, lines, names }, past);
  const later = finished.slice(past.length);
  return later.length > 0 ? tooEarlyFor(later) : { ok: true, done: past.map(({ name }) => name) };
}

const hashIn = ({ migration }: Line) => migration;

function tooEarlyFor(later: Finished): Outcome<RunResult> {
  return {
    ok: false,
    problems: [
      {
        code: "migration.unsupported_change",
        message:
          "This version of the framework makes the tables of an empty database, and cannot change them later yet.",
        where: later.map(({ name }) => ({ file: `migrations/${name}.json` })),
        fix: "Begin with an empty database.",
      },
    ],
  };
}

interface Run {
  readonly lease: Lease;
  readonly engine: Engine;
  /** What stood in the journal, and which names were taken, when this run got the lease. */
  readonly lines: Awaited<ReturnType<typeof readJournal>>;
  readonly names: ReadonlySet<string>;
}

/** The first run (rule 29): all tables of the last of these migrations. */
async function createAll({ lease, engine, lines, names }: Run, past: Finished): Promise<void> {
  const last = past.at(-1);
  if (last === undefined) {
    return;
  }
  const lineOf = (step: string): Line => ({
    ...{ migration: hashOf(last.migration), part: "expand", step, name: last.name },
  });
  const steps = firstSteps(engine, inOrder(tablesFor(engine, last.migration, past)));
  const started = new Set(lines.map(({ step }) => step));
  const unknown = steps.filter(({ makes, name }) => makes !== undefined && names.has(makes) && !started.has(name));
  if (unknown.length > 0) {
    throw stop({
      code: "migration.unknown_table",
      message: `This database has tables that no migration made: ${unknown.map(({ makes }) => makes).join(", ")}.`,
      where: unknown.map(({ makes }) => ({ place: `table ${makes}` })),
      fix: "Rename these tables, or the collections. If this is the database of another program, use an empty one.",
    });
  }
  const write = (written: readonly Line[], isFinished: boolean) =>
    lease.hold((query) => writeLines(query, engine, written, isFinished));

  await write([lineOf("begin")], true);
  const ended = new Set(lines.filter(({ isFinished }) => isFinished).map(({ step }) => step));
  for (const step of steps.filter(({ name }) => !ended.has(name))) {
    const line = lineOf(step.name);
    const run = () =>
      lease.hold(async (query) => {
        await writeLines(query, engine, [line], false);
        await step.run(query);
        await finishLine(query, engine, line);
      });
    // A run that slept finds its connection closed. It takes a new one, and looks again what is there (rule 18).
    await run().catch((error) => {
      if (error instanceof DatabaseError && error.code === "database.unavailable") {
        return run();
      }
      throw error;
    });
  }
  // The whole history counts as done. All in one statement: until then, the next run is still the first one.
  await write(
    past.flatMap(({ name, migration }) =>
      (["expand", "contract"] as const).flatMap((part) =>
        ["begin", "end"].map((step) => ({ migration: hashOf(migration), part, step, name })),
      ),
    ),
    true,
  );
}

/** Before all others, so a run that was killed leaves no records' table without them (RFC 35, "Tables and types"). */
const ofWorkspaces: readonly string[] = ["sys_directory", "sys_workspace"];
const inOrder = (tables: readonly Table[]): readonly Table[] => [
  ...tables.filter(({ name }) => ofWorkspaces.includes(name)),
  ...tables.filter(({ name }) => !ofWorkspaces.includes(name)),
];

/** Those of the last model, and those of its plugins that are disabled, without foreign keys. */
function tablesFor(engine: Engine, { model, hidden }: Migration, past: Finished): readonly Table[] {
  const made = tablesOf(
    engine,
    { ...model, collections: [...model.collections, ...hidden] },
    storedNames({ finished: past }),
  );
  if (!made.ok) {
    // Planning refuses these too, so only a file from another version of the framework comes here.
    const [first] = made.problems;
    throw stop({
      ...{ code: "migration.invalid_file", where: first?.where ?? [], fix: first?.fix ?? "Plan again." },
      message: first?.message ?? "This model has no tables.",
    });
  }
  const isHidden = ({ collection: { owner, id } }: Table) => hidden.some((one) => one.owner === owner && one.id === id);
  return made.tables.map((table) =>
    isHidden(table) ? { ...table, keys: table.keys.filter(({ kind }) => kind !== "fk") } : table,
  );
}

interface FirstStep {
  /** The journal keeps it. The same as in steps.ts. */
  readonly name: string;
  readonly makes?: string;
  /** Looks what is there, and does what is missing. */
  readonly run: (query: Query) => Promise<void>;
}

function firstSteps(engine: Engine, tables: readonly Table[]): readonly FirstStep[] {
  const ofKind = (table: Table, kind: "ix" | "fk") => table.keys.filter((key) => key.kind === kind);
  return [
    ...tables.map((table): FirstStep => {
      const { name, keys } = table;
      const alone = { ...table, keys: keys.filter(({ kind }) => kind === "pk" || kind === "uq") };
      return {
        ...{ name: `create-table ${name}`, makes: name },
        async run(query) {
          if (!(await namesOnServer(query, engine)).has(name)) {
            for (const statement of createStatements(engine, [alone])) {
              await query(statement, []);
            }
          }
          for (const key of ofKind(table, "ix")) {
            if (!(await hasKey(query, engine, "ix", name, key.name))) {
              await query(createIndex(engine, table, key), []);
            }
          }
        },
      };
    }),
    // After all tables, so that two collections can point to each other.
    ...tables.flatMap((table) =>
      ofKind(table, "fk").map(
        (key): FirstStep => ({
          name: `add-foreign-key ${key.name}`,
          async run(query) {
            if (!(await hasKey(query, engine, "fk", table.name, key.name))) {
              await query(addForeignKey(engine, table, key), []);
            }
          },
        }),
      ),
    ),
  ];
}
