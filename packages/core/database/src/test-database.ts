// Makes and removes a database for a test (RFC 33 rules 4 and 5). It stands here because only this package may use a
// driver. Nothing takes the name of a database to remove, so no other one can be meant by mistake.
import { randomBytes } from "node:crypto";
import type { Compilable } from "kysely";
import { type Answer, type DatabaseOptions, type Line, openPool } from "./connect/connect.ts";
import { createStatements, quoted, type Table } from "./tables/tables.ts";
import { checkedStatement, DatabaseError } from "./transaction/transaction.ts";

export interface TestDatabase {
  readonly name: string;
  /**
   * Also with connections that somebody left open. After an open transaction it fails when all is removed, so that the
   * test that calls it is named. A second time does nothing.
   */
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
    renew: "ANALYZE",
    mark: ["CREATE TABLE sys_test (made_at timestamptz(3) NOT NULL)", "INSERT INTO sys_test VALUES (now())"],
  },
  mariadb: {
    make: (name: string) => `CREATE DATABASE ${name}`,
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

/** Removes a database, and says whether a transaction in it was still open. */
const removers = {
  async postgres(query: Line["query"], name: string): Promise<boolean> {
    const open = await query(
      `SELECT pid FROM pg_stat_activity
       WHERE datname = '${name}' AND backend_type = 'client backend' AND xact_start IS NOT NULL`,
      [],
    );
    await query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`, []);
    return open.count > 0;
  },
  async mariadb(query: Line["query"], name: string): Promise<boolean> {
    const removeWithin = async (seconds: number) => {
      await query(`SET lock_wait_timeout = ${seconds}`, []);
      await query(`DROP DATABASE IF EXISTS ${name}`, []);
    };
    const isRemovedWithin = (seconds: number) =>
      removeWithin(seconds).then(
        () => true,
        () => false,
      );
    // An open transaction keeps the tables that it used, and the server would wait for it for a day. The server keeps
    // them too for a moment, while it cleans up after one that has ended. So only one that stays counts.
    if ((await isRemovedWithin(0)) || (await isRemovedWithin(1))) {
      return false;
    }
    const { rows } = await query(`SELECT ID AS id FROM information_schema.PROCESSLIST WHERE DB = '${name}'`, []);
    for (const { id } of rows) {
      // It may have ended meanwhile.
      await query(`KILL ${Number(id)}`, []).catch(() => {});
    }
    await removeWithin(3);
    // Without a connection nobody has a transaction, however long the server took.
    return rows.length > 0;
  },
};

async function removeDatabase(options: DatabaseOptions, name: string): Promise<void> {
  const pool = await openPool({ ...options, max: 1 });
  const wasOpen = await pool.use(({ query }) => removers[options.engine](query, name)).finally(() => pool.close());
  if (wasOpen) {
    throw new Error("This test left a transaction open. Wait for it, or end it, before the test ends.");
  }
}

/** `options` name the database of the setup, where nothing is written. The new one stands beside it. */
export async function makeTestDatabase(options: DatabaseOptions, tables: readonly Table[] = []): Promise<TestDatabase> {
  const name = `check_${randomBytes(8).toString("hex")}`;
  const { engine } = options;
  const own = { ...options, name };
  const { make, mark, renew } = statements[engine];
  let last = Promise.resolve();
  // One after another, so that a second one finds nothing left to do.
  const removeIt = () => {
    last = last.catch(() => {}).then(() => removeDatabase(options, name));
    return last;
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
