// The database that a command uses, and its one name (RFC 26 rules 26 to 28).
import { isIP } from "node:net";
import { join } from "node:path";
import { type LoadProblem, type Settings, safeText, safeValue } from "@unpublished/contracts";
import { type Environment, type Mode, readApp, readCore } from "@unpublished/kernel";
import type { failed } from "./answer.ts";

export interface Target {
  /** Such as `desk@localhost:5432`, always with the port. A name with letters that look like others is shown escaped. */
  readonly name: string;
  readonly engine: Engine;
  readonly host: string;
  readonly port: number;
  readonly database: string;
  /** The database with the list of companies. Absent: the app has one company. */
  readonly control?: string;
  /** In production too if the word "development" does not speak of this database. `because` says why. */
  readonly mode: Mode;
  /**
   * The settings of the framework with the password, for the connection. Everything but the secret itself is what was read
   * for this target, so nothing can be hit that was not shown.
   */
  readonly connect: () => Promise<Connection>;
}

export type Connection =
  { readonly ok: true; readonly core: Settings } | { readonly ok: false; readonly problems: readonly LoadProblem[] };

type Engine = "postgres" | "mariadb";
export type TargetRead =
  { readonly ok: true; readonly target: Target } | { readonly ok: false; readonly problems: readonly LoadProblem[] };

/** Those that the packages for the two databases use when no port is set. */
const defaultPorts: Readonly<Record<Engine, number>> = { postgres: 5432, mariadb: 3306 };

const mostBytes = 63;
/** With one of these, the shown name could get so long that it is cut, and two of them would look the same. */
const control = /\p{Cc}/u;
const secrets = ["databasePassword", "databaseMigrationPassword", "databaseCa"];
const hostName = /^[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,251}[A-Za-z0-9_])?$/;

const invalid = (setting: string, message: string, fix: string): LoadProblem => ({
  code: "settings.invalid_value",
  plugins: [],
  message: `"${setting}" of core ${message}`,
  where: [`settings["core"]["${setting}"]`],
  fix,
});

/** With a quotation mark or a backslash always escaped, or a name could look like the escaped form of another one. */
const shown = (database: string) => (/["\\]/.test(database) ? safeValue(database) : safeText(database));

/** Nothing of a wrong value is shown: somebody may have written a password in front of the host. */
function problemsOf(host: string, databases: Readonly<Record<string, string | undefined>>): LoadProblem[] {
  const isHost = isIP(host) !== 0 || hostName.test(host);
  return [
    ...(isHost
      ? []
      : [
          invalid(
            "databaseHost",
            "is no name of a host and no IP address, so the database has no clear name.",
            'write the host alone, such as "db.example.com" or "::1". The port, the user and the password have settings of their own.',
          ),
        ]),
    ...Object.entries(databases)
      .filter(([, name = ""]) => Buffer.byteLength(name) > mostBytes || control.test(name))
      .map(([setting]) =>
        invalid(
          setting,
          `has more than ${mostBytes} bytes, or a character that cannot be shown.`,
          "write the name of the database as its server has it.",
        ),
      ),
  ];
}

/**
 * `settings` is what `app.config.json` in `folder` has, and `variables` are those of the environment. No plugin is looked at
 * and no secret is followed before `connect`. `forMigrations`: with the account for migrations, if there is one.
 */
export async function targetOf(
  {
    folder,
    settings = {},
    forMigrations = false,
    needed = [],
  }: {
    readonly folder: string;
    readonly settings?: Readonly<Record<string, unknown>>;
    readonly forMigrations?: boolean;
    /** More settings that have to be there, by their names under `core`. */
    readonly needed?: readonly string[];
  },
  variables: Environment,
): Promise<TargetRead> {
  const required = ["databaseEngine", "databaseHost", "databaseName", ...needed];
  const read = await readCore({ settings, forMigrations, required, envFile: join(folder, ".env") }, variables);
  if (!read.ok) {
    return read;
  }
  const { core, mode, follow } = read;
  const [host, database] = [core.get<string>("databaseHost"), core.get<string>("databaseName")];
  const list = core.get<string>("workspaces") === "many" ? core.get<string>("controlDatabaseName") : undefined;
  const problems = problemsOf(host, { databaseName: database, controlDatabaseName: list });
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const engine = core.get<Engine>("databaseEngine");
  const port = core.get<number | undefined>("databasePort") ?? defaultPorts[engine];
  const name = `${shown(database)}@${isIP(host) === 6 ? `[${host}]` : host}:${port}`;
  return {
    ok: true,
    target: {
      ...{ name, engine, host, port, database, mode, connect: () => follow(secrets) },
      ...(list === undefined ? {} : { control: list }),
    },
  };
}

/** What is wrong can also be the lock file of the app. */
type TargetOfApp =
  Extract<TargetRead, { ok: true }> | { readonly ok: false; readonly problems: Parameters<typeof failed>[0] };

/** That of the app in `folder`, as this process sees it. It runs no code of the app. */
export async function targetOfApp(folder: string, { forMigrations = false } = {}): Promise<TargetOfApp> {
  const app = await readApp(folder);
  if (!app.ok) {
    return app;
  }
  const { settings = {} } = app.app.config;
  return targetOf({ folder, settings, forMigrations, needed: ["databaseUser"] }, process.env);
}

/**
 * For the window of an app. Nothing if nobody is there to read it, for an app without a database, and for one that cannot be
 * read: what is wrong, the app says itself.
 */
export async function nameOfTarget(folder: string, isPersonThere: boolean): Promise<string | undefined> {
  const read = isPersonThere ? await targetOfApp(folder) : undefined;
  return read?.ok ? read.target.name : undefined;
}
