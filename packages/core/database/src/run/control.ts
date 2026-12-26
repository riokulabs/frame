// Where the list of companies stands, and whether an app or a command may use it. With one company it is the database of
// the records, with many the control database.
import { type Database, type DatabaseOptions, type Engine, openPool, poolOf } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { accountTables, directoryTables, quoted, type Table } from "../tables/tables.ts";
import type { ServerAccess } from "./fits.ts";
import { namesOnServer, onServer, type Query } from "./journal.ts";
import { madeBefore } from "./months.ts";

/** All tables of the control database. What others point to comes first. */
export const controlTables = (engine: Engine): readonly Table[] => [
  ...directoryTables(engine, "many"),
  ...accountTables(engine),
];
/** In both databases: to whom the control database belongs, and where the list of the records went. */
export const homeTable = "sys_directory_home";
/** Counted tries count for a short time only, so they are left behind. */
export const triesTable = "sys_try";
/** What moves to the control database when an app gets many companies, in the order in which it can be added. */
export const movedTables = (engine: Engine): readonly Table[] =>
  [...directoryTables(engine, "one"), ...accountTables(engine)].filter(({ name }) => name !== triesTable);

export interface Home {
  /** Its own name when it was written. */
  readonly directory: string;
  /** The name of the database with the records. */
  readonly shared: string;
  /** `moving`: the old rows count until they are deleted. */
  readonly move: "moving" | "done";
}
const nameQuestion: Readonly<Record<Engine, string>> = {
  postgres: "SELECT pg_catalog.current_database() AS name",
  mariadb: "SELECT DATABASE() AS name",
};
export const nameIn = async (query: Query, engine: Engine): Promise<string> =>
  String((await query(nameQuestion[engine], [])).rows[0]?.["name"]);

/** With `lock`, nobody else changes it until the transaction ends. */
export async function homeIn(query: Query, lock = ""): Promise<Home | undefined> {
  const [row] = (await query(`SELECT directory, shared, move FROM sys_directory_home${lock}`, [])).rows;
  return row === undefined
    ? undefined
    : {
        ...{ directory: String(row["directory"]), shared: String(row["shared"]) },
        move: row["move"] === "done" ? "done" : "moving",
      };
}

const hasRow = async (query: Query, engine: Engine, table: string): Promise<boolean> =>
  (await query(`SELECT 1 FROM ${quoted(engine, table)} LIMIT 1`, [])).rows.length > 0;

/** Whether the list, a key or an account stands beside the records. */
export async function hasOldRows(query: Query, engine: Engine, names: ReadonlySet<string>): Promise<boolean> {
  for (const { name } of movedTables(engine)) {
    if (names.has(name) && (await hasRow(query, engine, name))) {
      return true;
    }
  }
  return false;
}

const hasCompanies = async (query: Query, engine: Engine, names: ReadonlySet<string>) =>
  names.has("sys_workspace") && (await hasRow(query, engine, "sys_workspace"));

const listElsewhere: MigrationProblem = {
  code: "workspace.list_elsewhere",
  message:
    "This database has workspaces, but no list of them: the app was switched to many workspaces before. " +
    "Set `workspaces` back to `many`.",
  where: [{ place: 'settings["core"]' }],
  fix: 'do that, or name the database of another app in "databaseName".',
};

/**
 * Where the list went, by the name that the control database had then. The database with the records keeps it from the
 * moment on in which it gave the list away.
 */
const movedToIn = async (query: Query, names: ReadonlySet<string>): Promise<string | undefined> =>
  names.has(homeTable) ? (await homeIn(query))?.directory : undefined;

const goneTo = (control: string): MigrationProblem => ({
  code: "workspace.list_elsewhere",
  message: `The list of workspaces of this app stands in the control database ${JSON.stringify(control)}.`,
  where: [{ place: 'settings["core"]["controlDatabaseName"]' }],
  fix: `write that name there, and "many" as "workspaces". If the database has another name now, write that one. Nothing was changed.`,
});

/** For an app with one company: whether its list has gone to a control database. Then nothing may be added beside it. */
export async function elsewhereIn(query: Query, engine: Engine): Promise<MigrationProblem | undefined> {
  const names = await namesOnServer(query, engine);
  const movedTo = await movedToIn(query, names);
  if (movedTo !== undefined) {
    return goneTo(movedTo);
  }
  if (!names.has("sys_directory")) {
    return undefined;
  }
  // In this order: another process can make the one company in between, and saves both rows at once. Asked the other way
  // round, its row beside the records would be there without a list.
  const hasOne = await hasCompanies(query, engine, names);
  const { rows } = await query("SELECT name FROM sys_directory LIMIT 2", []);
  const [only] = rows;
  const isElsewhere = only === undefined ? hasOne : rows.length > 1 || only["name"] !== "default";
  return isElsewhere ? listElsewhere : undefined;
}

export interface ControlFound {
  /** `move`: the old rows have to go there. `finish`: they have, and only the word for it is missing. */
  readonly next: "new" | "move" | "finish" | "none";
  readonly control: string;
  readonly records: string;
}
type Looked = { readonly found: ControlFound } | { readonly problem: MigrationProblem };

/**
 * Changes nothing. `records` is the database with the records. It asks two servers one after the other, and a run can end
 * the move in between. So what looks wrong is looked at once more.
 */
export async function lookAtControl(records: ServerAccess, control: ServerAccess): Promise<Looked> {
  const looked = await lookOnce(records, control);
  return "problem" in looked ? lookOnce(records, control) : looked;
}

async function lookOnce(records: ServerAccess, control: ServerAccess): Promise<Looked> {
  const { engine } = records;
  const here = await onServer(records.pool, engine, async (query) => {
    const names = await namesOnServer(query, engine);
    return {
      name: await nameIn(query, engine),
      hasCompanies: await hasCompanies(query, engine, names), // Before the list, as above.
      // Before the place where the list went: both change at once, so one of the two always tells of the move.
      hasOld: await hasOldRows(query, engine, names),
      movedTo: await movedToIn(query, names),
    };
  });
  return onServer(control.pool, engine, async (query): Promise<Looked> => {
    const before = await madeBefore(query, engine);
    if (before !== undefined) {
      return { problem: before };
    }
    const names = await namesOnServer(query, engine);
    const [name, home] = [await nameIn(query, engine), names.has(homeTable) ? await homeIn(query) : undefined];
    const problem = home === undefined ? withoutHome(engine, names, here) : withHome(home, name, here);
    if (problem !== undefined) {
      return { problem };
    }
    return { found: { next: nextOf(home, here), control: name, records: here.name } };
  });
}
function nextOf(home: Home | undefined, { hasOld, movedTo }: Here): ControlFound["next"] {
  if (home?.move === "done") {
    return "none";
  }
  if (hasOld && movedTo === undefined) {
    return "move";
  }
  return home === undefined ? "new" : "finish";
}
/** For whoever only uses the list, and does not make it. */
export const notMoved: MigrationProblem = {
  code: "migration.not_applied",
  message: "The control database does not have the list of workspaces yet.",
  where: [{ place: 'settings["core"]["controlDatabaseName"]' }],
  fix: "Expand the database first.",
};
/** The database with the records. */
export interface Here {
  readonly name: string;
  /** The list, a key or an account stands there. */
  readonly hasOld: boolean;
  readonly hasCompanies: boolean;
  /** Where its list went. */
  readonly movedTo: string | undefined;
}

/** What a run leaves when it was killed while it tried what its account may do, and the mark of a database for a test. */
const isHarmless = (name: string) => /^sys_try_[0-9a-f]{10}$|^sys_test$/u.test(name);

function withoutHome(engine: Engine, names: ReadonlySet<string>, here: Here): MigrationProblem | undefined {
  // On PostgreSQL an index has a name among the tables.
  const own = new Set(controlTables(engine).flatMap(({ name, keys }) => [name, ...keys.map((key) => key.name)]));
  const strange = [...names].filter((name) => !own.has(name) && !isHarmless(name));
  if (strange.length > 0) {
    const shown = strange.toSorted().slice(0, 20);
    return {
      code: "migration.unknown_table",
      message: `The control database has something that is not of its list: ${shown.join(", ")}.`,
      where: shown.map((name) => ({ place: `table ${name}` })),
      fix: 'Make an empty database, and write its name in "controlDatabaseName".',
    };
  }
  return listLost(here) ?? (here.movedTo === undefined ? undefined : goneTo(here.movedTo));
}

/** Companies without a list, and nothing that says where it went. The control database is not the right one then. */
const listLost = ({ hasCompanies, hasOld, movedTo }: Here): MigrationProblem | undefined =>
  hasCompanies && !hasOld && movedTo === undefined
    ? { ...listElsewhere, message: wrongControl, fix: rightControl }
    : undefined;
const wrongControl =
  "The control database is not the one of this app: its workspaces have no list there, and none beside the records.";
const rightControl = 'write the name of the database that has the list in "controlDatabaseName". Nothing was changed.';
/** `name` is that of the control database now, and `here` tells of the database with the records. */
export function withHome(home: Home, name: string, here: Here): MigrationProblem | undefined {
  // Under another name it is a copy, or it was renamed. It goes on: no other app has this one.
  if (home.directory === name && home.shared !== here.name) {
    return {
      code: "workspace.other_app",
      message:
        "This control database belongs to another app, or the database with the records of this app had another name.",
      where: [{ place: 'settings["core"]["controlDatabaseName"]' }],
      fix: "If it is another app, make a control database for this one. If it is the same, give the other database its old name back.",
    };
  }
  // A move that began with this one and was finished with another: what stands here is empty, or old.
  if (here.movedTo !== undefined) {
    return here.movedTo === home.directory ? undefined : goneTo(here.movedTo);
  }
  const lost = listLost(here);
  if (lost !== undefined) {
    return lost;
  }
  return home.move === "done" && here.hasOld
    ? {
        code: "workspace.moved_before",
        message:
          "The database with the records is older than the move of its list to the control database, which has newer workspaces and accounts.",
        where: [{ place: "the database" }],
        fix: "Put back a backup of it from after the move. Nothing was changed.",
      }
    : undefined;
}

/**
 * What keeps a command from using the list of companies, or nothing. Without `control`, the app has one company, and its
 * list has to stand beside the records. It changes nothing.
 */
export async function listFits(
  records: Database,
  control: Omit<DatabaseOptions, "keyOf"> | undefined,
): Promise<MigrationProblem | undefined> {
  const { engine } = records;
  const here: ServerAccess = { engine, pool: poolOf(records) };
  if (control === undefined) {
    return onServer(here.pool, engine, (query) => elsewhereIn(query, engine));
  }
  const pool = await openPool({ ...control, max: 1 });
  try {
    const looked = await lookAtControl(here, { engine, pool });
    if ("problem" in looked) {
      return looked.problem;
    }
    return looked.found.next === "none" ? undefined : notMoved;
  } finally {
    await pool.close();
  }
}
