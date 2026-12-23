// The three tables that a run keeps for itself (RFC 19), and how it speaks to the server.
import type { Connection, Engine, Pool } from "../connect/connect.ts";
import { type Column, createStatements, type Table } from "../tables/tables.ts";

export type Query = Connection["query"];

const types = {
  postgres: { text: 'COLLATE "C"', moment: "timestamptz(3)", json: "jsonb" },
  mariadb: { text: "COLLATE utf8mb4_nopad_bin", moment: "datetime(3)", json: "json" },
};

/** They belong to the whole database, so they have no `workspace_id`. */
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
      ],
    ),
  ];
}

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
  ],
};

export const usualIdleMs = 20_000;

/** Runs `work` with a connection of a run. The pool takes the settings away again. */
export function onServer<T>(
  pool: Pool,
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

const here = { postgres: "current_schema()", mariadb: "DATABASE()" };

/** Makes those that are missing (rule 15). One that another run makes at the same moment counts as made. */
export async function makeJournal(query: Query, engine: Engine): Promise<void> {
  const mark = engine === "postgres" ? "$1" : "?";
  const isThere = async (name: string) =>
    (
      await query(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = ${here[engine]} AND table_name = ${mark}`,
        [name],
      )
    ).count > 0;
  for (const missing of journalTables(engine)) {
    if (await isThere(missing.name)) {
      continue;
    }
    for (const statement of createStatements(engine, [missing])) {
      try {
        await query(statement, []);
      } catch (error) {
        // The servers have several errors for this, so the table itself is the answer.
        if (!(await isThere(missing.name))) {
          throw error;
        }
      }
    }
  }
}
