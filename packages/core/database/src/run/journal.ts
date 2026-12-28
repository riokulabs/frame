// The tables that a run keeps for itself (RFC 19), and how it speaks to the server.
import type { Connection, Engine, Pool } from "../connect/connect.ts";
import { type Column, createStatements, type Table } from "../tables/tables.ts";
import { type Calls, inTransaction } from "../transaction/transaction.ts";
import { beginForm, formTable, ownForm } from "./form.ts";

export type Query = Connection["query"];

const types = {
  postgres: { text: 'COLLATE "C"', moment: "timestamptz(3)", json: "jsonb" },
  mariadb: { text: "COLLATE utf8mb4_nopad_bin", moment: "datetime(3)", json: "json" },
};

/** They belong to the whole database, so they have no `workspace_id`. The first one says for which version all others are. */
export function journalTables(engine: Engine): readonly Table[] {
  const { text, moment, json } = types[engine];
  const column = (name: string, form: Column["form"], type: string, required = true): Column => ({
    name,
    form,
    type,
    required,
  });
  const table = (name: string, primary: readonly string[], columns: readonly Column[]): Table => ({
    ...{ name, columns, collection: { owner: "core", id: name } },
    keys: [{ name: `${name}_pk`, kind: "pk", columns: primary }],
  });
  return [
    table(
      formTable,
      ["one"],
      [
        column("one", "integer", "smallint"),
        // The highest form for which expanding began, the highest for which it ended, the lowest that may still use the database, and
        // the highest whose new columns all have their values.
        ...["begun", "expanded", "oldest", "filled"].map((name) => column(name, "integer", "integer")),
      ],
    ),
    table(
      "sys_migration",
      ["migration", "part", "step"],
      [
        column("migration", "text", `varchar(71) ${text}`),
        column("part", "text", `varchar(8) ${text}`),
        column("step", "text", `varchar(190) ${text}`),
        column("name", "text", `varchar(64) ${text}`),
        column("change", "json", json, false),
        column("started_at", "datetime", moment),
        column("finished_at", "datetime", moment, false),
      ],
    ),
    table(
      "sys_migration_lease",
      ["id"],
      [
        column("id", "integer", "smallint"),
        column("holder", "integer", "bigint"),
        column("expires_at", "datetime", moment),
      ],
    ),
    table(
      "sys_process",
      ["id"],
      [
        column("id", "id", "uuid"),
        column("migration", "text", `varchar(71) ${text}`),
        column("seen_at", "datetime", moment),
        // For whoever wants to know which servers run. Each can be empty: a release that does not know one still runs.
        column("release", "text", `varchar(64) ${text}`, false),
        column("form", "integer", "bigint", false),
        column("role", "text", `varchar(16) ${text}`, false),
        column("name", "text", `varchar(190) ${text}`, false),
        column("connections", "integer", "bigint", false),
        column("started_at", "datetime", moment, false),
        // Its work at fixed times. Left out if it runs no jobs.
        column("plan", "text", `varchar(71) ${text}`, false),
        // Every transaction that it began before this moment has ended. Empty until its first look.
        column("settled_at", "datetime", moment, false),
      ],
    ),
  ];
}

/** Only the one that says for which version a database is. The control database has it too, and no journal. */
export const formTables = (engine: Engine): readonly Table[] =>
  journalTables(engine).filter(({ name }) => name === formTable);

/**
 * What an account or a server has set otherwise must not change what a run does: a text that is too long is refused and
 * never cut, and the tables stand where the app looks for them (RFC 16 rule 42). The server closes the connection once it was idle for
 * `idleMs` (rule 18).
 */
const settings = {
  postgres: (idleMs: number) => [
    // Without `pg_temp`, a temporary table would be found before ours.
    "SET search_path = public, pg_temp",
    "SET TimeZone = 'UTC'",
    "SET DateStyle = 'ISO'",
    "SET extra_float_digits = 1",
    "SET client_encoding = 'UTF8'",
    `SET idle_session_timeout = ${idleMs}`,
    `SET idle_in_transaction_session_timeout = ${idleMs}`,
  ],
  mariadb: (idleMs: number) => [
    "SET NAMES utf8mb4",
    `SET SESSION wait_timeout = ${Math.ceil(idleMs / 1000)}, time_zone = '+00:00', foreign_key_checks = 1,
      unique_checks = 1, sql_select_limit = 18446744073709551615,
      sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE'`,
    "SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED",
    // At REPEATABLE READ, a transaction that locks a row which came after its first question is refused, instead of not seeing it.
    "SET SESSION innodb_snapshot_isolation = 1",
  ],
};

export const usualIdleMs = 20_000;

/** Runs questions on a server. */
export type Asks = <T>(pool: Pick<Pool, "use">, engine: Engine, work: (query: Query) => Promise<T>) => Promise<T>;

const asApp =
  (kind: keyof Calls): Asks =>
  (pool, engine, work) =>
    inTransaction(engine, pool, kind, (ask, inTurn) => work((text, values) => inTurn(() => ask(text, values))));
/**
 * What a running app asks by itself. A program that gives each transaction another connection can stand before the server, so all of it
 * stands in one, with its settings. All questions of `work` see one moment.
 */
export const readAsApp = asApp("read");
/** The same for what is saved. */
export const saveAsApp = asApp("transaction");

/**
 * Only for a run that changes the database, which goes straight to the server: the settings count for the connection, and a
 * program in between would give it to others with them. The pool takes them away again.
 */
export function onServer<T>(
  pool: Pick<Pool, "use">,
  engine: Engine,
  work: (query: Query, connection: Connection) => Promise<T>,
  idleMs = usualIdleMs,
): Promise<T> {
  return pool.use(async (connection) => {
    await setUp(connection, engine, idleMs);
    return work(connection.query, connection);
  });
}

export async function setUp(connection: Connection, engine: Engine, idleMs = usualIdleMs): Promise<void> {
  for (const setting of settings[engine](idleMs)) {
    await connection.query(setting, []);
  }
}

const questions = {
  postgres: {
    // Also what this account may not read, and views and sequences: each of them has taken its name.
    names: `SELECT c.relname AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema()`,
    ix: "SELECT 1 FROM pg_catalog.pg_indexes WHERE schemaname = current_schema() AND tablename = $1 AND indexname = $2",
    fk: `SELECT 1 FROM pg_catalog.pg_constraint k JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relname = $1 AND k.conname = $2`,
    column: `SELECT 1 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relname = $1 AND a.attname = $2 AND NOT a.attisdropped`,
    required: `SELECT 1 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relname = $1 AND a.attname = $2 AND a.attnotnull AND NOT a.attisdropped`,
  },
  mariadb: {
    names: "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()",
    ix: `SELECT 1 FROM information_schema.statistics
      WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?`,
    fk: `SELECT 1 FROM information_schema.table_constraints
      WHERE table_schema = DATABASE() AND table_name = ? AND constraint_name = ?`,
    column: `SELECT 1 FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
    required: `SELECT 1 FROM information_schema.columns
      WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ? AND is_nullable = 'NO'`,
  },
};

/** The names that are taken in this database. */
export async function namesOnServer(query: Query, engine: Engine): Promise<ReadonlySet<string>> {
  return new Set((await query(questions[engine].names, [])).rows.map(({ name }) => String(name)));
}

/** Whether this table has an index, a constraint, a column or a required column of this name. */
export const hasKey = async (
  query: Query,
  engine: Engine,
  kind: "ix" | "fk" | "column" | "required",
  table: string,
  name: string,
) => (await query(questions[engine][kind], [table, name])).count > 0;

/**
 * Whether a build of this index was cut off. Only PostgreSQL leaves one behind. The name counts for the whole schema, so
 * the table has to be the right one too.
 */
export const isInvalid = async (query: Query, engine: Engine, table: string, name: string): Promise<boolean> =>
  engine === "postgres" && (await query(invalid, [table, name])).count > 0;
const invalid = `SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class x ON x.oid = i.indexrelid
  JOIN pg_catalog.pg_class c ON c.oid = i.indrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relname = $1 AND x.relname = $2 AND NOT i.indisvalid`;

const changing = {
  postgres: `SELECT 1 FROM pg_catalog.pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()
    AND state = 'active' AND query ~* '^\\s*(create|alter|drop)\\s'`,
  mariadb: `SELECT 1 FROM information_schema.processlist WHERE db = DATABASE() AND id <> CONNECTION_ID()
    AND info RLIKE '^[[:space:]]*(create|alter|drop)[[:space:]]'`,
};

/** Whether the server still works on a change of a table. It goes on with one also when the run that asked for it is dead. */
export const isChanging = async (query: Query, engine: Engine): Promise<boolean> =>
  (await query(changing[engine], [])).count > 0;

/** Makes those that are missing (rule 15). One that another run makes at the same moment counts as made. */
export async function makeJournal(
  query: Query,
  engine: Engine,
  tables = journalTables(engine),
  own = ownForm,
): Promise<void> {
  const isThere = async ({ name }: Table) => (await namesOnServer(query, engine)).has(name);
  for (const table of tables) {
    for (const statement of (await isThere(table)) ? [] : createStatements(engine, [table])) {
      try {
        await query(statement, []);
      } catch (error) {
        // The servers have several errors for this, so the table itself is the answer.
        if (!(await isThere(table))) {
          throw error;
        }
      }
    }
    if (table.name === formTable) {
      await beginForm(query, engine, own);
    }
  }
}

export interface Line {
  readonly migration: string;
  readonly part: "expand" | "contract";
  readonly step: string;
  /** Of the file. */
  readonly name: string;
}

type ReadLine = Line & { readonly isFinished: boolean };
/** A form of our own tables stands in the journal under this, where a migration of the app has its hash. */
const formMark = "form ";
export const formOf = (form: number) => ({ name: `${formMark}${form}`, migration: { hash: `${formMark}${form}` } });

/** Of the migrations of the app. Whoever compares them with its files must not meet our own. */
export const readJournal = async (query: Query): Promise<readonly ReadLine[]> =>
  (await readLines(query)).filter(({ migration }) => !migration.startsWith(formMark));
export const readFormLines = async (query: Query): Promise<readonly ReadLine[]> =>
  (await readLines(query)).filter(({ migration }) => migration.startsWith(formMark));

async function readLines(query: Query): Promise<readonly ReadLine[]> {
  const { rows } = await query("SELECT migration, part, step, name, finished_at FROM sys_migration", []);
  return rows.map(({ migration, part, step, name, finished_at: end }) => ({
    ...{ migration: String(migration), part: part === "contract" ? part : "expand", step: String(step) },
    ...{ name: String(name), isFinished: end !== null },
  }));
}

const now = { postgres: "clock_timestamp()", mariadb: "UTC_TIMESTAMP(3)" };
const unlessThere = { postgres: "ON CONFLICT DO NOTHING", mariadb: "ON DUPLICATE KEY UPDATE step = step" };

/** In one statement, so all of them stand there or none. One that is there already stays as it is. */
export async function writeLines(query: Query, engine: Engine, lines: readonly Line[], isFinished: boolean) {
  const place = (index: number) => (engine === "postgres" ? `$${index + 1}` : "?");
  const end = isFinished ? now[engine] : "NULL";
  const rows = lines.map(
    (_, at) => `(${[0, 1, 2, 3].map((part) => place(at * 4 + part)).join(", ")}, ${now[engine]}, ${end})`,
  );
  await query(
    `INSERT INTO sys_migration (migration, part, step, name, started_at, finished_at)
     VALUES ${rows.join(", ")} ${unlessThere[engine]}`,
    lines.flatMap(({ migration, part, step, name }) => [migration, part, step, name]),
  );
}

/**
 * What contracting does before its first step that the older release would notice. As long as nothing else stands in the
 * journal, the beginning can be taken back (rules 45 and 46).
 */
export const isOnlyChecking = ({ step }: Pick<Line, "step">): boolean =>
  step === "begin" || /^(fill|find)[ -]/.test(step);

/** As if contracting this migration had never begun. */
export async function dropContracting(query: Query, engine: Engine, migration: string): Promise<void> {
  const mark = engine === "postgres" ? "$1" : "?";
  await query(`DELETE FROM sys_migration WHERE migration = ${mark} AND part = 'contract'`, [migration]);
}

/** As if this step had never begun. */
export async function dropLine(query: Query, engine: Engine, { migration, part, step }: Line): Promise<void> {
  const [first, second, third] = engine === "postgres" ? ["$1", "$2", "$3"] : ["?", "?", "?"];
  await query(`DELETE FROM sys_migration WHERE migration = ${first} AND part = ${second} AND step = ${third}`, [
    migration,
    part,
    step,
  ]);
}

export async function finishLine(query: Query, engine: Engine, { migration, part, step }: Line): Promise<void> {
  const [first, second, third] = engine === "postgres" ? ["$1", "$2", "$3"] : ["?", "?", "?"];
  await query(
    `UPDATE sys_migration SET finished_at = ${now[engine]}
     WHERE migration = ${first} AND part = ${second} AND step = ${third}`,
    [migration, part, step],
  );
}
