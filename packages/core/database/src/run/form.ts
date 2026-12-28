// For which version of the framework a database is (RFC 42). Asked before anything else is read or written there.
import type { Engine, Pool } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { formTable, ownForm } from "../transaction/transaction.ts";
import type { Asks, Query } from "./journal.ts";
import { isClosedToAccount, notOpenedYet } from "./no-rights.ts";

export { formTable, ownForm };

/** Which forms a version knows: its own, and the oldest that it can bring along, with the last version that has that one. */
export interface FormRange {
  readonly own: number;
  readonly reaches: { readonly form: number; readonly version: string };
}
export const ownRange: FormRange = { own: ownForm, reaches: { form: 1, version: "1" } };

/** `serve`: to use the database. `change`: to expand or contract it. */
export type FormUse = "serve" | "change";

/** An error names this many tables at most. */
const most = 20;

// Only tables: on PostgreSQL, an index on a table of the app has a name that begins like ours.
const tablesOf: Readonly<Record<Engine, string>> = {
  postgres: `SELECT c.relname AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND NOT c.relispartition`,
  mariadb: "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()",
};
/** Without what a run only tries out, and the mark of a database for a test. */
const isOurs = (name: string) => name.startsWith("sys_") && !name.startsWith("sys_try_") && name !== "sys_test";

interface Form {
  readonly begun: number;
  readonly expanded: number;
  readonly oldest: number;
}

/** The names first and the row after them: the first run makes this table before all others, so it never looks like half a restore. */
async function readForm(query: Query, engine: Engine): Promise<{ readonly form?: Form; readonly others: string[] }> {
  const names = (await query(tablesOf[engine], [])).rows.map(({ name }) => String(name)).filter(isOurs);
  const others = names.filter((name) => name !== formTable).toSorted();
  if (!names.includes(formTable)) {
    return { others };
  }
  const [row] = (await query(`SELECT begun, expanded, oldest FROM ${formTable} WHERE one = 1`, [])).rows;
  return row === undefined
    ? { others }
    : {
        form: { begun: Number(row["begun"]), expanded: Number(row["expanded"]), oldest: Number(row["oldest"]) },
        others,
      };
}

/** Why this version must not use the database, or nothing. An empty database is no problem here: whoever serves finds no migration in it. */
export async function formProblem(
  query: Query,
  engine: Engine,
  use: FormUse,
  { own, reaches }: FormRange = ownRange,
): Promise<MigrationProblem | undefined> {
  const { form, others } = await readForm(query, engine);
  if (form === undefined) {
    return others.length === 0 ? undefined : unknown(others);
  }
  if (form.oldest > own) {
    return tooOld(own, `This database needs form ${form.oldest} or newer of the framework.`);
  }
  if (use === "change" && form.begun > own) {
    return tooOld(own, `A newer version of the framework has changed this database to form ${form.begun}.`);
  }
  const has = form.expanded === 0 ? form.begun : form.expanded;
  if (use === "change" && has < reaches.form) {
    return skipped(has, reaches);
  }
  return use === "serve" && form.expanded < own ? notExpanded : undefined;
}

/**
 * An app waits for the rights that the first run gives it. For a run, a table that it may not read is a fault.
 *
 * Asks once more if the answer would be that nobody knows the version. On MariaDB, the names of the tables can be newer than the rows
 * that one transaction sees, and then a first run beside it looks like half a restore.
 */
export async function askForm(
  { pool, engine }: { readonly pool: Pick<Pool, "use">; readonly engine: Engine },
  ask: Asks,
  use: FormUse,
  range?: FormRange,
): Promise<MigrationProblem | undefined> {
  const look = () =>
    ask(pool, engine, (query) => formProblem(query, engine, use, range)).catch((error: unknown) => {
      if (use === "serve" && isClosedToAccount(error)) {
        return notOpenedYet(formTable);
      }
      throw error;
    });
  const problem = await look();
  return problem?.code === "migration.unknown_version" ? look() : problem;
}

const unknown = (tables: readonly string[]): MigrationProblem => ({
  code: "migration.unknown_version",
  message: "This database has tables of the framework, and nothing in it says for which version they are.",
  where: tables.slice(0, most).map((name) => ({ place: `table ${name}` })),
  fix: "Bring back the whole backup, and not a part of it. In development, make an empty database, and expand it.",
});

const tooOld = (own: number, what: string): MigrationProblem => ({
  code: "migration.release_too_old",
  message: `${what} This version knows form ${own}.`,
  where: [{ place: `table ${formTable}` }],
  fix: "Start a newer version of the framework. Only a backup leads back.",
});

const skipped = (found: number, { version }: FormRange["reaches"]): MigrationProblem => ({
  code: "migration.version_skipped",
  message: `This database has form ${found} of the framework, and this version cannot bring it along from there.`,
  where: [{ place: `table ${formTable}` }],
  fix: `Install version ${version} first, and expand and contract with it. Then come back to this one.`,
});

const notExpanded: MigrationProblem = {
  code: "migration.not_applied",
  message: "This database was not brought to this version of the framework yet.",
  where: [{ place: `table ${formTable}` }],
  fix: "Expand the database with the files of this release.",
};

const unlessThere = { postgres: "ON CONFLICT DO NOTHING", mariadb: "ON DUPLICATE KEY UPDATE one = one" };

/**
 * Right after its table, and before any other table of the framework. A new database never had what an older version looks for, so none
 * may use it. A row that is there stays as it is.
 */
export async function beginForm(query: Query, engine: Engine, own = ownForm): Promise<void> {
  await query(
    `INSERT INTO ${formTable} (one, begun, expanded, oldest, filled) VALUES (1, ${own}, 0, ${own}, ${own}) ${unlessThere[engine]}`,
    [],
  );
}

/**
 * The form that all tables have by now, once none is missing. A first run of an older version can have been cut off, and this one made
 * the rest: then some still have the form with which that run began.
 */
export async function formOfTables(query: Query, own: number): Promise<number> {
  const [row] = (await query(`SELECT begun, expanded FROM ${formTable} WHERE one = 1`, [])).rows;
  const [begun, expanded] = [Number(row?.["begun"]), Number(row?.["expanded"])];
  if (expanded === 0 && begun < own) {
    await formReached(query, "expanded", begun);
  }
  return expanded === 0 ? begun : expanded;
}

/** `begun` before the first step of a form, and `expanded` after its last one. It never goes back. */
export async function formReached(
  query: Query,
  what: "begun" | "expanded" | "oldest" | "filled",
  form: number,
): Promise<void> {
  await query(`UPDATE ${formTable} SET ${what} = ${form} WHERE ${what} < ${form}`, []);
}

/** From now on, no version that only knows an older form may use this database. Nothing leads back. */
export const raiseOldest = (query: Query, form: number): Promise<void> => formReached(query, "oldest", form);
/** From now on, every version reads and writes the new columns of this form alone. */
export const raiseFilled = (query: Query, form: number): Promise<void> => formReached(query, "filled", form);

export async function readNumbers(query: Query): Promise<Form> {
  const [row] = (await query(`SELECT begun, expanded, oldest FROM ${formTable} WHERE one = 1`, [])).rows;
  return { begun: Number(row?.["begun"]), expanded: Number(row?.["expanded"]), oldest: Number(row?.["oldest"]) };
}

/** Once all tables of this version are there. */
export const endForm = (query: Query, own = ownForm): Promise<void> => formReached(query, "expanded", own);
