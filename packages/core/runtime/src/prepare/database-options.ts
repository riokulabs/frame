// The history, the tables and the address of the database of an app (RFC 20 rules 29 to 34). It asks no database.
import type { LoadedApp, LoadProblem, Secret, Settings } from "@unpublished/contracts";
import {
  checkHistory,
  type DatabaseOptions,
  type DatabaseProblem,
  type Engine,
  type History,
  keyOf,
  lateUniqueSince,
  type MigrationProblem,
  readHistory,
  storedNames,
  tablesOf,
} from "@unpublished/database";
import type { Model, Ref } from "@unpublished/schema";
import type { AppModel } from "./read-model.ts";

/** What `openDatabase` takes. */
export interface AppDatabase extends Omit<DatabaseOptions, "signal"> {
  readonly keyOf: ReturnType<typeof keyOf>;
  /** The database with the list of companies, on the same server and with the same account. Absent: the app has one company. */
  readonly controlName?: string;
}
type Outcome<T, Problem> = ({ readonly ok: true } & T) | { readonly ok: false; readonly problems: readonly Problem[] };

const usesDatabase = ({ collections }: Model) => collections.length > 0;

/** The settings of the framework that an app with this model cannot do without (rule 29). */
export const requiredFor = (model: Model): readonly string[] =>
  usesDatabase(model) ? ["databaseEngine", "databaseHost", "databaseName", "databaseUser"] : [];

/**
 * The step `migrations`. An app that is checked with nothing from outside may still be without its first finished
 * migration (rule 30). Then nothing is compared.
 */
export async function historyOf(
  folder: string,
  { model, packages }: AppModel,
  outside: boolean,
): Promise<Outcome<{ readonly history: History; readonly isCompared: boolean }, MigrationProblem>> {
  const read = await readHistory(folder);
  if (!read.ok) {
    return read;
  }
  const { history } = read;
  const isCompared = outside || !usesDatabase(model) || history.finished.length > 0;
  const compared = isCompared ? await checkHistory(folder, model, packages) : [];
  const problems = compared.length > 0 ? compared : lateUniqueSince(history, model);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, history, isCompared };
}

/** The step `tables`. Without a collection, or without an address when nothing from outside is read, there is no database. */
export function databaseOf(
  { core, mode }: Pick<LoadedApp, "core" | "mode">,
  model: Model,
  history: History,
  forMigrations: boolean,
): Outcome<{ readonly database?: AppDatabase }, DatabaseProblem | LoadProblem> {
  if (!usesDatabase(model)) {
    return { ok: true };
  }
  const engine = core.get<Engine | undefined>("databaseEngine");
  const engines: readonly Engine[] = engine === undefined ? ["postgres", "mariadb"] : [engine]; // RFC 26 rule 19.
  const outcomes = engines.map((one) => tablesOf(one, model, storedNames(history)));
  const found = outcomes.flatMap((one) => (one.ok ? [] : one.problems));
  const problems = [
    ...new Map(found.map((problem) => [JSON.stringify(problem), problem])).values(),
    ...socketProblems(core),
  ];
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const address = addressOf(core, forMigrations);
  if (address === undefined) {
    return { ok: true };
  }
  // Everywhere else each kept statement is built anew as well, and compared (RFC 58).
  const usual = mode.mode === "production" ? "kept" : "compared";
  const statements = core.get<DatabaseOptions["statements"]>("databaseStatements") ?? usual;
  const tables = outcomes.flatMap((one) => (one.ok ? one.tables : []));
  const own = tables.filter(({ name }) => !name.startsWith("sys_"));
  const keyOfRef = ({ owner, id }: Ref) => JSON.stringify([owner, id]);
  const called = new Map(model.collections.map((one) => [keyOfRef(one), one.name]));
  const keys = new Map(tables.map(({ name, keys: all }) => [name, all]));
  const names = new Map(own.map(({ name, collection }) => [name, called.get(keyOfRef(collection))]));
  return {
    ok: true,
    database: {
      ...{ ...address, statements, keyOf: keyOf(tables) },
      ...{ collectionOf: (table: string) => names.get(table), keysOf: (table: string) => keys.get(table) },
    },
  };
}

/** Where the database is and who opens it, for whoever needs no model. Nothing if one of the needed settings is absent. */
export function addressOf(core: Settings, forMigrations: boolean): Omit<AppDatabase, "keyOf"> | undefined {
  const engine = core.get<Engine | undefined>("databaseEngine");
  const [host, name] = ["databaseHost", "databaseName"].map((setting) => core.get<string | undefined>(setting));
  const { user, password } = accountOf(core, forMigrations);
  if (engine === undefined || host === undefined || name === undefined || user === undefined) {
    return undefined;
  }
  const port = core.get<number | undefined>("databasePort");
  const controlName = core.get<string>("workspaces") === "many" ? core.get<string>("controlDatabaseName") : undefined;
  return {
    ...{ engine, host, name, user, max: core.get<number>("databaseConnections") },
    ...(port === undefined ? {} : { port }),
    ...(controlName === undefined ? {} : { controlName }),
    ...(password === undefined ? {} : { password }),
    ...tlsOf(core),
  };
}

/**
 * Who opens the database (RFC 26 rule 48). The two for migrations belong together: the password of the app never goes to
 * the server with the name of the other account.
 */
function accountOf(core: Settings, forMigrations: boolean): { user: string | undefined; password: Secret | undefined } {
  const user = core.get<string | undefined>("databaseUser");
  const own = core.get<string | undefined>("databaseMigrationUser");
  const password = core.get<Secret | undefined>("databaseMigrationPassword");
  return forMigrations && (own !== undefined || password !== undefined)
    ? { user: own ?? user, password }
    : { user, password: core.get<Secret | undefined>("databasePassword") };
}

function tlsOf(core: Settings): Pick<DatabaseOptions, "tls"> {
  if (!core.get<boolean>("databaseTls")) {
    return { tls: false };
  }
  const ca = core.get<Secret | undefined>("databaseCa")?.reveal();
  // Whoever prints the options does not see the certificate.
  return ca === undefined ? {} : { tls: Object.defineProperty({ ca }, "ca", { enumerable: false }) };
}

/** A driver encrypts nothing over a socket, and does not say so. No name of a host has such a sign. */
const socketProblems = (core: Settings): LoadProblem[] =>
  core.get<boolean>("databaseTls") && /[/\\]/.test(core.get<string | undefined>("databaseHost") ?? "")
    ? [
        {
          code: "settings.invalid_value",
          plugins: [],
          message: '"databaseHost" of core is the path of a socket, and a connection over one is never encrypted.',
          where: ['settings["core"]["databaseHost"]'],
          fix: 'name a host, or set "databaseTls" to false in the same place.',
        },
      ]
    : [];
