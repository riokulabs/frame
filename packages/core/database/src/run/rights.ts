// Gives the account of the app the rights that it needs, table by table (RFC 19 rules 52 to 55, 62 and 63).
import type { Engine } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { isFoldTableName, isLinkTableName, literal, quoted } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import type { Query } from "./journal.ts";
import { RunStopped } from "./lease.ts";

export interface AppAccount {
  readonly user: string;
  /** Only on MariaDB. Absent: `%`. */
  readonly host?: string;
}

/**
 * Gives the rights that are missing in these tables. With `rights`, those, for a table that this file does not name. Throws
 * `RunStopped` when one cannot be given.
 */
export type Give = (query: Query, tables: readonly string[], rights?: readonly Right[]) => Promise<void>;

const [read, add, change, remove] = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;
export type Right = typeof read | typeof add | typeof change | typeof remove;

const all = [read, add, change, remove];
/** A link is there or not. Nothing in it can change. */
const ofLinks = [read, add, remove];
/** What happened stays as it was written. Only the procedure takes a whole month away, once it is old. */
const ofHistory = [read, add];

/** Every table of the framework stands here, but for those of folded forms and of links, so that a new one gets no right that nobody thought of. */
const own: ReadonlyMap<string, readonly Right[]> = new Map([
  // Rule 52
  ...[
    ...["sys_member", "sys_record", "sys_counter", "sys_made", "sys_request_key", "sys_trash", "sys_trash_link"],
    ...["sys_member_role", "sys_access", "sys_token", "sys_token_secret", "sys_job", "sys_job_name"],
    ...["sys_job_count", "sys_schedule", "sys_taken"],
  ].map((table): [string, readonly Right[]] => [table, all]),
  ...["sys_commit", "sys_change", "sys_change_values", "sys_change_large"].map((table): [string, readonly Right[]] => [
    table,
    ofHistory,
  ]),
  // Which release is the newest. Nobody forgets one of them.
  ["sys_plan", [read, add]],
  ["sys_plan_now", [read, add, change]],
  // Whoever could write here could have a whole year of the history emptied at once.
  ["sys_emptied", [read]],
  // Whoever could write here could open the database to an older version.
  ["sys_form", [read]],
  // Rule 53. Whoever could write here could say that a migration had run.
  ["sys_migration", [read]],
  ["sys_migration_lease", [read]],
  ["sys_process", all],
  // RFC 45 rule 39
  ["sys_user", [read, add]],
  ["sys_user_password", [read, add, change]],
  ["sys_sign_in", [read, add, remove]],
  ["sys_link", all],
  // RFC 52
  ["sys_try", [read, add, remove]],
  // RFC 35 rule 40
  ["sys_directory", [read, add, change]],
  ["sys_directory_home", [read]],
  ["sys_token_key", [read]],
  ["sys_workspace", [read, add, change]],
]);

const rightsByForm = (table: string) => {
  if (isLinkTableName(table)) {
    return ofLinks;
  }
  return table.startsWith("sys_") && !isFoldTableName(table) ? undefined : all;
};

/** A collection gives all four, and so does the table with its folded forms. No collection has a name with this beginning. */
export function rightsIn(table: string): readonly Right[] {
  const rights = own.get(table) ?? rightsByForm(table);
  if (rights === undefined) {
    throw new TypeError(`Say in rights.ts what the account of the app may do in the table ${table}.`);
  }
  return rights;
}

const refusal = (message: string, table?: string): MigrationProblem => ({
  code: "migration.not_allowed",
  message,
  where: table === undefined ? [] : [{ place: `table ${table}` }],
  fix: "Name an account that is there, and run with one that may give it rights.",
});

/** What is wrong with this name before anybody asks the server (rule 63). */
export function wrongAccount(app: AppAccount | undefined): MigrationProblem | undefined {
  if (app?.user === "") {
    return refusal("The account of the app has no name.");
  }
  // On both servers it means every account, on PostgreSQL also with quotes.
  if (app?.user.toLowerCase() === "public") {
    return refusal('"public" means every account of the server, so the app cannot have this one.');
  }
  return undefined;
}

/** Without `app`, the app has the account of the run, and nothing is given (rule 54). */
export function rightsFor(engine: Engine, app: AppAccount | undefined): Give {
  if (app === undefined) {
    return async () => {};
  }
  const { prepare, held, to } = servers[engine](app);
  const missingIn = async (query: Query, tables: readonly string[], rights?: readonly Right[]) => {
    const has = await held(query);
    return tables
      .map((table) => ({ table, rights: (rights ?? rightsIn(table)).filter((right) => !has.has(`${right} ${table}`)) }))
      .filter(({ rights }) => rights.length > 0);
  };
  return async (query, tables, rights) => {
    const missing = await missingIn(query, tables, rights);
    if (missing.length === 0) {
      return;
    }
    let at: string | undefined;
    try {
      await prepare(query);
      for (const { table, rights } of missing) {
        at = table;
        await query(`GRANT ${rights.join(", ")} ON ${quoted(engine, table)} TO ${to}`, []);
      }
    } catch (error) {
      if (error instanceof DatabaseError && error.code === "database.failed") {
        throw new RunStopped(refusal("The account of the app could not get its rights.", at));
      }
      throw error;
    }
    // PostgreSQL only warns when whoever gives may give no right, or not all of them.
    const [still] = engine === "postgres" ? await missingIn(query, tables, rights) : [];
    if (still !== undefined) {
      throw new RunStopped(refusal("The account of the app could not get all of its rights.", still.table));
    }
  };
}

/** The account of the app as it stands in a statement. */
export const nameOf = (engine: Engine, app: AppAccount): string => servers[engine](app).to;

interface Server {
  /** Refuses an account that is not there, or lets the server do so. */
  readonly prepare: (query: Query) => Promise<void>;
  /** Such as "SELECT ticket". */
  readonly held: (query: Query) => Promise<ReadonlySet<string>>;
  readonly to: string;
}

const servers: Readonly<Record<Engine, (app: AppAccount) => Server>> = {
  postgres: ({ user }) => ({
    async prepare(query) {
      // As texts: in a statement, PostgreSQL cuts a name after 63 bytes, and that could be another account.
      if ((await query("SELECT 1 FROM pg_catalog.pg_roles WHERE rolname::text = $1::text", [user])).count === 0) {
        throw new RunStopped(refusal("The account of the app is not there."));
      }
    },
    async held(query) {
      const { rows } = await query(
        `SELECT p.kind || ' ' || c.relname AS held
         FROM pg_catalog.pg_class c
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_catalog.pg_roles a ON a.rolname::text = $1::text
         CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p (kind)
         WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND has_table_privilege(a.oid, c.oid, p.kind)`,
        [user],
      );
      return new Set(rows.map(({ held }) => String(held)));
    },
    to: quoted("postgres", user),
  }),
  mariadb: ({ user, host = "%" }) => ({
    async prepare(query) {
      // Without it, giving a right to an account that is not there would make one, without a password (rule 55).
      await query("SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',NO_AUTO_CREATE_USER')", []);
    },
    async held(query) {
      const { rows } = await query(
        `SELECT grantee AS account, CONCAT(privilege_type, ' ', table_name) AS held
         FROM information_schema.table_privileges WHERE table_schema = DATABASE()`,
        [],
      );
      // Compared here, because the server takes "App" for "app". An account that may not see this gives all again.
      const account = `'${user}'@'${host}'`;
      return new Set(rows.filter((row) => row.account === account).map(({ held }) => String(held)));
    },
    // Always with the host: without it, some names are roles, and "public" is everybody.
    to: `${literal("mariadb", user)}@${literal("mariadb", host)}`,
  }),
};
