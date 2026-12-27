// Whether the account of the app may do more than an app needs (RFC 20 rules 47 and 48).
import { type Database, type Engine, poolOf } from "./connect/connect.ts";
import { readAsApp } from "./run/run.ts";
import type { DatabaseProblem } from "./tables/tables.ts";
import { DatabaseError } from "./transaction/transaction.ts";

/** Each row is a right that an app does not need, with the account that has it and the one that asks. */
const questions: Readonly<Record<Engine, string>> = {
  // A member of a role can become it with SET ROLE, also when it does not inherit from it. So each of them is asked about.
  postgres: `SELECT 1 AS holder, 1 AS account
    FROM pg_catalog.pg_roles r
    WHERE pg_catalog.pg_has_role(r.oid, 'MEMBER') AND (
      r.rolsuper
      OR r.rolname IN ('pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program')
      OR pg_catalog.has_schema_privilege(r.oid, pg_catalog.current_schema(), 'CREATE')
      OR EXISTS (
        SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relowner = r.oid AND c.relkind IN ('r', 'p') AND n.nspname = pg_catalog.current_schema()))
    LIMIT 1`,
  // The name of a database in a right is a pattern, that of a table is not.
  mariadb: `SELECT grantee AS holder, CURRENT_USER() AS account FROM information_schema.user_privileges
      WHERE privilege_type IN ('ALTER', 'CREATE', 'DROP', 'SUPER', 'FILE')
    UNION SELECT grantee, CURRENT_USER() FROM information_schema.schema_privileges
      WHERE privilege_type IN ('ALTER', 'CREATE', 'DROP') AND DATABASE() LIKE table_schema
    UNION SELECT grantee, CURRENT_USER() FROM information_schema.table_privileges
      WHERE privilege_type IN ('ALTER', 'CREATE', 'DROP') AND table_schema = DATABASE()`,
};

/** MariaDB writes an account as app@% in one place and as 'app'@'%' in the other. A host has no @. */
const asHolder = (account: unknown) => String(account).replace(/^(.*)@([^@]*)$/s, "'$1'@'$2'");

/** Nothing when the account is right, and also when the server does not answer the question. It names no account. */
export async function accountProblem(database: Database): Promise<DatabaseProblem | undefined> {
  try {
    const { rows } = await readAsApp(poolOf(database), database.engine, (query) =>
      query(questions[database.engine], []),
    );
    // An account that may read the table of all accounts sees the rights of the others too. Compared here, because the
    // server takes "App" for "app".
    const own = rows.filter(({ holder, account }) => database.engine === "postgres" || holder === asHolder(account));
    if (own.length === 0) {
      return undefined;
    }
  } catch (error) {
    if (error instanceof DatabaseError) {
      return undefined;
    }
    throw error;
  }
  return {
    code: "database.account_too_strong",
    message: "The account of the app may change tables, or do things outside its database.",
    where: [{ place: 'settings["core"]["databaseUser"]' }],
    fix: "Use an account that may only read, add, change and delete records in the tables of the app.",
  };
}
