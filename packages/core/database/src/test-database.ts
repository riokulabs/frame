// Makes and removes a database for a test (RFC 33 rules 4 and 5). It stands here because only this package may use a
// driver. Nothing takes the name of a database to remove, so no other one can be meant by mistake.
import { randomBytes } from "node:crypto";
import type { Compilable } from "kysely";
import { type Answer, type DatabaseOptions, openPool } from "./connect/connect.ts";
import { createStatements, quoted, type Table } from "./tables/tables.ts";
import { checkedStatement, DatabaseError } from "./transaction/transaction.ts";

export interface TestDatabase {
  readonly name: string;
  /** Also with connections that somebody left open. A second time does nothing. */
  remove(): Promise<void>;
  /** After many new rows. Until then, a plan rests on what the server knew before. */
  renewStatistics(table: string): Promise<void>;
  /** How the server would run a statement that a session of this workspace may send. As text, and different on each. */
  planOf(workspaceId: string, statement: Compilable<unknown>): Promise<string>;
}

const statements = {
  postgres: {
    // `template1` may have another encoding, and nobody can copy it while somebody else is connected to it.
    make: (name: string) => `CREATE DATABASE ${name} ENCODING 'UTF8' LOCALE 'C' TEMPLATE template0`,
    remove: (name: string) => `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`,
    renew: "ANALYZE",
    mark: ["CREATE TABLE sys_test (made_at timestamptz(3) NOT NULL)", "INSERT INTO sys_test VALUES (now())"],
  },
  mariadb: {
    make: (name: string) => `CREATE DATABASE ${name}`,
    remove: (name: string) => `DROP DATABASE IF EXISTS ${name}`,
    renew: "ANALYZE TABLE",
    mark: ["CREATE TABLE sys_test (made_at datetime(3) NOT NULL)", "INSERT INTO sys_test VALUES (UTC_TIMESTAMP(3))"],
  },
};

type Statement = ReturnType<typeof checkedStatement>;

/** Gives the rows of the last one. */
async function run(options: DatabaseOptions, statements: readonly (string | Statement)[]): Promise<Answer["rows"]> {
  const pool = await openPool({ ...options, max: 1 });
  try {
    return await pool.use(async (connection) => {
      let rows: Answer["rows"] = [];
      for (const one of statements) {
        const { sql, parameters } = typeof one === "string" ? { sql: one, parameters: [] } : one;
        ({ rows } = await connection.query(sql, parameters));
      }
      return rows;
    });
  } finally {
    await pool.close();
  }
}

/** `options` name the database of the setup, where nothing is written. The new one stands beside it. */
export async function makeTestDatabase(options: DatabaseOptions, tables: readonly Table[] = []): Promise<TestDatabase> {
  const name = `check_${randomBytes(8).toString("hex")}`;
  const { engine } = options;
  const own = { ...options, name };
  const { make, remove, mark, renew } = statements[engine];
  const removeIt = async () => {
    await run(options, [remove(name)]);
  };
  await run(options, [make(name)]);
  try {
    // The mark is first: without it, a later run does not know what a killed one left behind.
    await run(own, [...mark, ...createStatements(engine, tables)]);
  } catch (error) {
    // The first error says what is wrong. What cannot be removed now, a later run removes by its mark.
    await removeIt().catch(() => {});
    throw error;
  }
  return {
    ...{ name, remove: removeIt },
    renewStatistics: async (table) => {
      const rows = await run(own, [`${renew} ${quoted(engine, table)}`]);
      // MariaDB does not fail. It says in a row what is wrong.
      if (rows.some(({ Msg_type: type }) => type === "Error")) {
        throw new DatabaseError("database.failed", "The database did not renew its statistics. Is there such a table?");
      }
    },
    planOf: async (workspaceId, statement) => {
      const { sql, parameters } = checkedStatement(statement, engine, workspaceId);
      const rows = await run(own, [{ sql: `EXPLAIN ${sql}`, parameters }]);
      return rows.map((row) => Object.values(row).join(" ")).join("\n");
    },
  };
}
