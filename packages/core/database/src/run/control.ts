// Where the list of companies stands, and whether an app or a command may use it. With one company it is the database of
// the records, with many the control database.
import { type Database, type DatabaseOptions, type Engine, openPool, poolOf } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { accountTables, directoryTables, quoted, type Table } from "../tables/tables.ts";
import type { ServerAccess } from "./fits.ts";
import { askForm, type FormRange, type FormUse, formProblem } from "./form.ts";
import { type Asks, formTables, namesOnServer, type Query, readAsApp } from "./journal.ts";
import { madeBefore } from "./months.ts";
import { isClosedToAccount, notOpenedYet } from "./no-rights.ts";

/** All tables of the control database. What others point to comes first. */
export const controlTables = (engine: Engine): readonly Table[] => [
  ...directoryTables(engine),
  ...accountTables(engine),
];
/** In both databases: to whom the control database belongs, and where the list of the records went. */
export const homeTable = "sys_directory_home";
/** Counted tries count for a short time only, so they are left behind. */
export const triesTable = "sys_try";
/** What moves to the control database when an app gets many companies, in the order in which it can be added. */
export const movedTables = (engine: Engine): readonly Table[] =>
  controlTables(engine).filter(({ name }) => name !== triesTable && name !== homeTable);
/**
 * A server that was frozen during the move can still save these two beside the records. Nobody reads them there. All other
 * rows need a user, and that is gone.
 */
export const lateTables: readonly string[] = ["sys_link", triesTable];

export interface Home {
  /** Its own name when it was written. */
  readonly directory: string;
  /** The name of the database with the records. */
  readonly shared: string;
  readonly move: "moving" | "done";
  /** Random, and the same in both databases. Only the control database that has it is the right one. */
  readonly mark: string;
}
const nameQuestion: Readonly<Record<Engine, string>> = {
  postgres: "SELECT pg_catalog.current_database() AS name",
  mariadb: "SELECT DATABASE() AS name",
};
export const nameIn = async (query: Query, engine: Engine): Promise<string> =>
  String((await query(nameQuestion[engine], [])).rows[0]?.["name"]);

/** With `lock`, nobody else changes it until the transaction ends. */
export async function homeIn(query: Query, lock = ""): Promise<Home | undefined> {
  const [row] = (await query(`SELECT directory, shared, move, mark FROM ${homeTable}${lock}`, [])).rows;
  return row === undefined
    ? undefined
    : {
        ...{ directory: String(row["directory"]), shared: String(row["shared"]), mark: String(row["mark"]) },
        move: row["move"] === "done" ? "done" : "moving",
      };
}

const hasRow = async (query: Query, engine: Engine, table: string): Promise<boolean> =>
  (await query(`SELECT 1 FROM ${quoted(engine, table)} LIMIT 1`, [])).rows.length > 0;

/** Whether the list, a key or an account stands beside the records. `isLate`: only what no late server can have saved. */
export async function hasOldRows(query: Query, engine: Engine, names: ReadonlySet<string>, isLate = false) {
  const looked = movedTables(engine).filter(({ name }) => names.has(name) && !(isLate && lateTables.includes(name)));
  for (const { name } of looked) {
    if (await hasRow(query, engine, name)) {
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

/** The row beside the records says where their list went. It comes with the deletion of the old rows, and stays. */
const goneIn = async (query: Query, names: ReadonlySet<string>): Promise<Home | undefined> =>
  names.has(homeTable) ? homeIn(query) : undefined;

/** `now`: the control database that the settings name, or none for an app with one company. */
export function goneTo({ directory }: Home, now?: string): MigrationProblem {
  const right = JSON.stringify(directory);
  const where = [{ place: 'settings["core"]["controlDatabaseName"]' }];
  const message = `The list of workspaces of this app went to the control database ${right}.`;
  return now === directory
    ? {
        ...{ code: "workspace.list_elsewhere", where },
        message: `${message} The one that has this name now is another one, without that list.`,
        fix: "Put back a backup of the control database. Nothing was changed.",
      }
    : {
        ...{ code: "workspace.list_elsewhere", where, message },
        fix:
          now === undefined
            ? `write that name there, and "many" as "workspaces".`
            : `write that name there. If ${JSON.stringify(now)} was used for a move that was not finished, empty it: it can have old passwords and keys. Nothing was changed.`,
      };
}

/** For an app with one company: whether its list has gone to a control database. Then nothing may be added beside it. */
export async function elsewhereIn(query: Query, engine: Engine): Promise<MigrationProblem | undefined> {
  const names = await namesOnServer(query, engine);
  const gone = await goneIn(query, names);
  if (gone !== undefined) {
    return goneTo(gone);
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

/** The list went to a control database of another name: this one was renamed, or it is a copy. */
export interface RenamedControl {
  readonly before: string;
  readonly now: string;
}
export interface ControlFound {
  /** `move`: the old rows have to go there. `finish`: they have, and only the word for it is missing. */
  readonly next: "new" | "move" | "finish" | "none";
  readonly control: string;
  readonly records: string;
  /** Another name than now, which the control database had when the list went there. It was renamed, or this is a copy. */
  readonly before?: string;
}
/** A run asks another way than an app, and may use fewer databases. */
export interface Looking {
  readonly ask: Asks;
  readonly use: FormUse;
  /** Absent: the forms of this version. */
  readonly range?: FormRange;
}
type Looked = { readonly found: ControlFound } | { readonly problem: MigrationProblem };

/**
 * Changes nothing. `records` is the database with the records. It asks two servers one after the other, and a run can end
 * the move in between. So what looks wrong is looked at once more.
 */
export async function lookAtControl(records: ServerAccess, control: ServerAccess, how: Looking): Promise<Looked> {
  const looked = await lookOnce(records, control, how);
  return "problem" in looked ? lookOnce(records, control, how) : looked;
}

/** The order counts, because a move can end in between: first the companies, then their list, then where it went. */
async function lookBeside(query: Query, engine: Engine): Promise<Here> {
  const names = await namesOnServer(query, engine);
  const name = await nameIn(query, engine);
  const companies = await hasCompanies(query, engine, names);
  const hasOld = await hasOldRows(query, engine, names);
  const gone = await goneIn(query, names);
  const hasStray = gone !== undefined && (await hasOldRows(query, engine, names, true));
  return { name, hasCompanies: companies, hasOld, gone, hasStray };
}

/** `behind`: a run would help. But it helps only in the right database, so that is found out first. */
async function versionOf(query: Query, engine: Engine, { use, range }: Looking) {
  const form = await formProblem(query, engine, use, range);
  if (form?.code === "migration.not_applied") {
    return { behind: form };
  }
  return { refused: form ?? (await madeBefore(query, engine)) };
}

async function lookOnce(records: ServerAccess, control: ServerAccess, how: Looking): Promise<Looked> {
  const { ask } = how;
  const { engine } = records;
  const here = await ask(records.pool, engine, (query) => lookBeside(query, engine));
  return ask(control.pool, engine, async (query): Promise<Looked> => {
    const { refused, behind } = await versionOf(query, engine, how);
    if (refused !== undefined) {
      return { problem: refused };
    }
    const names = await namesOnServer(query, engine);
    const [name, home] = [await nameIn(query, engine), names.has(homeTable) ? await homeIn(query) : undefined];
    const problem = home === undefined ? withoutHome(engine, name, names, here) : withHome(home, name, here);
    if (problem !== undefined) {
      return { problem };
    }
    const next = nextOf(home, here);
    if (behind !== undefined && next === "none") {
      return { problem: behind };
    }
    const before = here.gone?.directory;
    const renamed = before === undefined || before === name ? {} : { before };
    return { found: { next, control: name, records: here.name, ...renamed } };
  });
}
function nextOf(home: Home | undefined, { hasOld, gone }: Here): ControlFound["next"] {
  if (gone !== undefined) {
    return home?.move === "done" ? "none" : "finish";
  }
  return hasOld ? "move" : "new";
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
  readonly gone: Home | undefined;
  /** The list has gone, and all the same something stands there that no late server can have saved. */
  readonly hasStray: boolean;
}

/** What a run leaves when it was killed while it tried what its account may do, and the mark of a database for a test. */
const isHarmless = (name: string) => /^sys_try_[0-9a-f]{10}$|^sys_test$/u.test(name);

function withoutHome(
  engine: Engine,
  name: string,
  names: ReadonlySet<string>,
  here: Here,
): MigrationProblem | undefined {
  // On PostgreSQL an index has a name among the tables.
  const own = new Set(
    [...controlTables(engine), ...formTables(engine)].flatMap(({ name, keys }) => [
      name,
      ...keys.map((key) => key.name),
    ]),
  );
  const strange = [...names].filter((one) => !own.has(one) && !isHarmless(one));
  if (strange.length > 0) {
    const shown = strange.toSorted().slice(0, 20);
    return {
      code: "migration.unknown_table",
      message: `The control database has something that is not of its list: ${shown.join(", ")}.`,
      where: shown.map((one) => ({ place: `table ${one}` })),
      fix: 'Make an empty database, and write its name in "controlDatabaseName".',
    };
  }
  return here.gone === undefined ? listLost(here) : goneTo(here.gone, name);
}

/** Companies without a list, and nothing that says where it went. The control database is not the right one then. */
const listLost = ({ hasCompanies, hasOld }: Here): MigrationProblem | undefined =>
  hasCompanies && !hasOld ? { ...listElsewhere, message: wrongControl, fix: rightControl } : undefined;
const wrongControl =
  "The control database is not the one of this app: its workspaces have no list there, and none beside the records.";
const rightControl = 'write the name of the database that has the list in "controlDatabaseName". Nothing was changed.';
/** Under another name it is a copy, or it was renamed. That goes on: no other app has this one. */
export const ofOtherApp = (home: Home, control: string, records: string): MigrationProblem | undefined =>
  home.directory === control && home.shared !== records
    ? {
        code: "workspace.other_app",
        message:
          "This control database belongs to another app, or the database with the records of this app had another name.",
        where: [{ place: 'settings["core"]["controlDatabaseName"]' }],
        fix: "If it is another app, make a control database for this one. If it is the same, give the other database its old name back.",
      }
    : undefined;

export const movedBefore: MigrationProblem = {
  code: "workspace.moved_before",
  message:
    "The database with the records is older than the move of its list to the control database, which has newer workspaces and accounts.",
  where: [{ place: "the database" }],
  fix: "Put back a backup of it from after the move. Nothing was changed.",
};

/** `name` is that of the control database now. */
function withHome(home: Home, name: string, here: Here): MigrationProblem | undefined {
  const other = ofOtherApp(home, name, here.name);
  if (other !== undefined) {
    return other;
  }
  if (here.gone === undefined) {
    return home.move === "done" ? movedBefore : listLost(here);
  }
  if (here.gone.mark !== home.mark) {
    return goneTo(here.gone, name);
  }
  return here.hasStray ? movedBefore : undefined;
}

/**
 * What keeps a server or a command from using these databases, or nothing: this version must not use one of them, or the list of
 * companies is not where it has to be. Without `control`, the app has one company, and its list has to stand beside the records. It
 * changes nothing. Whoever writes anything asks this first.
 */
export async function listFits(
  records: Database,
  control: Omit<DatabaseOptions, "keyOf"> | undefined,
  onRenamed: (names: RenamedControl) => void = () => {},
): Promise<MigrationProblem | undefined> {
  const here: ServerAccess = { engine: records.engine, pool: poolOf(records) };
  const form = await askForm(here, readAsApp, "serve");
  if (form !== undefined && form.code !== "migration.not_applied") {
    return form;
  }
  try {
    // Waiting for a run does not help where the list is elsewhere, so that is said first.
    return (await listProblem(here, control, onRenamed)) ?? form;
  } catch (error) {
    // The run that goes on has made the list, and gives the right to read it next. In a control database, that can be a later run.
    const waitsFor = form ?? (control && notOpenedYet("sys_directory"));
    if (waitsFor !== undefined && isClosedToAccount(error)) {
      return waitsFor;
    }
    throw error;
  }
}

async function listProblem(
  here: ServerAccess,
  control: Omit<DatabaseOptions, "keyOf"> | undefined,
  onRenamed: (names: RenamedControl) => void,
): Promise<MigrationProblem | undefined> {
  const { engine } = here;
  if (control === undefined) {
    return readAsApp(here.pool, engine, (query) => elsewhereIn(query, engine));
  }
  const pool = await openPool({ ...control, max: 1 });
  try {
    const looked = await lookAtControl(here, { engine, pool }, { ask: readAsApp, use: "serve" });
    if ("problem" in looked) {
      return looked.problem;
    }
    const { next, before, control: now } = looked.found;
    if (next !== "none") {
      return notMoved;
    }
    if (before !== undefined) {
      onRenamed({ before, now });
    }
    return undefined;
  } finally {
    await pool.close();
  }
}
