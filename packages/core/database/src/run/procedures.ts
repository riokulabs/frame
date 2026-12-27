// The procedures in the database of an app. They run with the rights of the account for migrations, so each does one thing
// that the account of the app may not do itself, and refuses everything else.
import type { Engine } from "../connect/connect.ts";
import { literal } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import type { Query } from "./journal.ts";
import { RunStopped } from "./lease.ts";

/** Takes the name of a table and a day. */
export interface Procedure {
  readonly name: string;
  /**
   * What stands between AS and the end. The head stands in it too: whether a database has this procedure is seen by the body
   * alone.
   */
  readonly bodies: Readonly<Record<Engine, string>>;
}

/** With what each of them runs. It gives up after a second, because everybody else who comes to the table waits behind it. */
export const heads: Readonly<Record<Engine, string>> = {
  postgres:
    "LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET timezone = 'UTC' " +
    "SET datestyle = 'ISO' SET lock_timeout = '1s'",
  mariadb: "MODIFIES SQL DATA SQL SECURITY DEFINER",
};

const making: Readonly<Record<Engine, (one: Procedure) => string>> = {
  postgres: ({ name, bodies }) =>
    `CREATE OR REPLACE PROCEDURE ${name}(of_table text, of_day date) ${heads.postgres} ` +
    `AS ${literal("postgres", bodies.postgres)}`,
  mariadb: ({ name, bodies }) =>
    `CREATE OR REPLACE PROCEDURE ${name}(of_table varchar(64), of_day date) ${heads.mariadb} ${bodies.mariadb}`,
};
const present: Readonly<Record<Engine, (name: string) => string>> = {
  postgres: (name) => `SELECT p.prosrc AS body FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = current_schema() AND p.proname = '${name}'`,
  mariadb: (name) => `SELECT routine_definition AS body FROM information_schema.routines
    WHERE routine_schema = DATABASE() AND routine_name = '${name}'`,
};

/** Makes the procedure, or brings it to this release. `to` is the account of the app, as it stands in a statement. */
export async function makeProcedure(
  query: Query,
  engine: Engine,
  one: Procedure,
  to: string | undefined,
): Promise<void> {
  const name = engine === "postgres" ? `${one.name}(text, date)` : one.name;
  try {
    const { rows } = await query(present[engine](one.name), []);
    // MariaDB takes the right to call it away from everybody when it is replaced.
    if (rows.length !== 1 || rows[0]?.body !== one.bodies[engine]) {
      await query(making[engine](one), []);
    }
    if (engine === "postgres") {
      // Everybody may call a new one. Also after a run that was killed right behind the statement above.
      await query(`REVOKE ALL ON PROCEDURE ${name} FROM PUBLIC`, []);
    }
    if (to !== undefined) {
      await query(`GRANT EXECUTE ON PROCEDURE ${name} TO ${to}`, []);
    }
  } catch (error) {
    if (error instanceof DatabaseError && error.code === "database.failed") {
      throw new RunStopped({
        code: "migration.not_allowed",
        message: `This account may not make the procedure ${one.name}, or not let the account of the app call it.`,
        where: [{ place: `procedure ${one.name}` }],
        fix: 'Give the account for migrations all rights in this database "WITH GRANT OPTION".',
      });
    }
    throw error;
  }
}
