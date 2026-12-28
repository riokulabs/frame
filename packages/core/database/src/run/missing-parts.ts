// Whether everything that the migrations made is still there. A restore that was cut off can have brought the journal back, which
// says that all of them ran, and not what comes behind it.
import { type Database, type Engine, poolOf } from "../connect/connect.ts";
import type { History, MigrationProblem } from "../plan/plan.ts";
import type { Table } from "../tables/tables.ts";
import { allStepsOf } from "./change-tables.ts";
import { tablesFor } from "./first-run.ts";
import { fits } from "./fits.ts";
import { journalTables, type Query, readAsApp, readJournal } from "./journal.ts";

/** As `fits`, and then looks whether a part of the database is missing. It costs more, so it is asked when something starts. */
export const fitsWhole = async (database: Database, history: History): Promise<MigrationProblem | undefined> =>
  (await fits(database, history)) ?? missingParts(database, history);

/** An error names this many places at most. */
const most = 20;

/** Asked twice before it says no: a run that contracts can take something away between the journal and the look at the tables. */
async function missingParts(database: Database, history: History): Promise<MigrationProblem | undefined> {
  const { engine } = database;
  const look = () => readAsApp(poolOf(database), engine, (query) => missingIn(query, engine, history));
  const missing = (await look()).length === 0 ? [] : await look();
  const what =
    missing.length === 1 ? "1 table or key that they made is" : `${missing.length} tables or keys that they made are`;
  return missing.length === 0
    ? undefined
    : {
        code: "migration.parts_missing",
        message: `This database says that all migrations have run, and ${what} missing.`,
        where: missing.slice(0, most).map((place) => ({ place })),
        fix: "Bring back the whole backup, and not a part of it. It is whole only if the command that brings it back ended without an error.",
      };
}

async function missingIn(query: Query, engine: Engine, { finished }: History): Promise<readonly string[]> {
  const last = finished.at(-1);
  if (last === undefined) {
    return [];
  }
  const lines = await readJournal(query);
  const known = new Set(finished.map(({ migration }) => migration.hash));
  // A newer release takes keys away already while it expands, and this one goes on beside it.
  const isBesideNewer = lines.some(({ migration }) => !known.has(migration));
  const isContracted = (hash: string | undefined) =>
    lines.some((line) => line.migration === hash && line.part === "contract" && line.step === "end" && line.isFinished);
  const later = new Set(
    finished
      .slice(1)
      .filter(({ migration }) => !isContracted(migration.hash))
      .flatMap((one) => keysOfContracting(engine, finished, one)),
  );
  const { tables, keys } = await partsOnServer(query, engine);
  return [...tablesFor(engine, last.migration, finished), ...journalTables(engine)].flatMap((table) => {
    if (!tables.has(table.name)) {
      return [`table ${table.name}`];
    }
    return keys === undefined
      ? []
      : neededKeys(table, isBesideNewer)
          .filter((name) => !keys.has(name) && !later.has(name))
          .map((name) => `key ${name} of the table ${table.name}`);
  });
}

/** Those that hold records together. Without an ordinary index, the app is only slower, and somebody may have put a better one there. */
function neededKeys({ name, keys, folds, links }: Table, isBesideNewer: boolean): readonly string[] {
  // Which other keys our own tables have depends on their form.
  const isOwn = name.startsWith("sys_") && folds === undefined && links === undefined;
  const kinds = isOwn || isBesideNewer ? ["pk"] : ["pk", "uq", "fk"];
  return keys.filter(({ kind }) => kinds.includes(kind)).map((key) => key.name);
}

type Finished = History["finished"];
/** What comes only when this migration is contracted. */
const keysOfContracting = (engine: Engine, finished: Finished, one: Finished[number]): readonly string[] =>
  allStepsOf(engine, finished, one).contract.flatMap((step) =>
    step.kind === "sql" && step.about !== undefined && "key" in step.about ? [step.about.key.name] : [],
  );

/** A dump of PostgreSQL makes the keys last of all, and one of MariaDB makes each table with its keys, so there the tables are enough. */
async function partsOnServer(query: Query, engine: Engine) {
  const { rows } = await query(parts[engine], []);
  const namesOf = (kind: string) => new Set(rows.filter((row) => row["kind"] === kind).map(({ name }) => String(name)));
  return { tables: namesOf("table"), keys: engine === "postgres" ? namesOf("key") : undefined };
}
const parts: Readonly<Record<Engine, string>> = {
  // A unique key is an index too. One whose making was cut off holds nothing.
  postgres: `SELECT c.relname::text AS name, 'table' AS kind FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND NOT c.relispartition
    UNION ALL SELECT x.relname::text, 'key' FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class x ON x.oid = i.indexrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = x.relnamespace
      WHERE n.nspname = current_schema() AND i.indisunique AND i.indisvalid AND NOT x.relispartition
    UNION ALL SELECT k.conname::text, 'key' FROM pg_catalog.pg_constraint k
      JOIN pg_catalog.pg_namespace n ON n.oid = k.connamespace
      WHERE n.nspname = current_schema() AND k.contype = 'f'`,
  mariadb: "SELECT table_name AS name, 'table' AS kind FROM information_schema.tables WHERE table_schema = DATABASE()",
};
