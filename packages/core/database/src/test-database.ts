// Makes and removes a database for a test (RFC 33 rules 4 and 5). It stands here because only this package may use a
// driver. Nothing takes the name of a database to remove, only a mark, so no other one can be meant by mistake. It also looks whether
// the database of a setup is empty, and removes what a killed run left behind (rules 3 and 5).
import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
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
  /**
   * Sends a statement as it is, past every check of a session, and gives its rows. For what no code may do, such as making a
   * migration older.
   */
  send(statement: string): Promise<Answer["rows"]>;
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
    const open = async () => {
      const { rows } = await query(
        `SELECT pid || ' ' || xact_start AS transaction FROM pg_stat_activity
         WHERE datname = '${name}' AND backend_type = 'client backend' AND xact_start IS NOT NULL`,
        [],
      );
      return rows.map(({ transaction }) => transaction);
    };
    // Every single statement is a transaction too, also that of another test process, which asks each test database
    // whether it is old. So here as well, only one that stays counts.
    let left = await open();
    const end = performance.now() + 1000;
    while (left.length > 0 && performance.now() < end) {
      await setTimeout(50);
      const now = await open();
      left = left.filter((one) => now.includes(one));
    }
    await query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`, []);
    return left.length > 0;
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

/** Says whether a transaction in it was still open. */
async function dropDatabase(options: DatabaseOptions, name: string): Promise<boolean> {
  const pool = await openPool({ ...options, max: 1 });
  return await pool.use(({ query }) => removers[options.engine](query, name)).finally(() => pool.close());
}

async function removeDatabase(options: DatabaseOptions, name: string): Promise<void> {
  if (await dropDatabase(options, name)) {
    throw new Error("This test left a transaction open. Wait for it, or end it, before the test ends.");
  }
}

const mayNotCreate = "This account may not create a database. Give it this right, or name another account.";
const isNotAllowed = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && (error.cause?.code === "42501" || error.cause?.code === 1044);

/** Nothing is sent before this, and the text that was given is not shown. */
function checkedMark(mark: string): string {
  if (!/^[0-9a-f]{8}$/.test(mark)) {
    throw new TypeError("The mark of a test process has to be 8 digits from 0 to 9 and a to f.");
  }
  return mark;
}

/**
 * `options` name the database of the setup, where nothing is written. The new one stands beside it. `mark` is that of
 * this process, for `removeTestDatabasesOf`.
 */
export async function makeTestDatabase(
  options: DatabaseOptions,
  tables: readonly Table[] = [],
  mark?: string,
): Promise<TestDatabase> {
  const name = `check_${mark === undefined ? "" : checkedMark(mark)}${randomBytes(mark === undefined ? 8 : 4).toString("hex")}`;
  const { engine } = options;
  const own = { ...options, name };
  const { make, mark: made, renew } = statements[engine];
  let last = Promise.resolve();
  // One after another, so that a second one finds nothing left to do.
  const removeIt = () => {
    last = last.catch(() => {}).then(() => removeDatabase(options, name));
    return last;
  };
  await run(options, [make(name)]).catch((error) => {
    throw isNotAllowed(error) ? new DatabaseError("database.failed", mayNotCreate, error.cause) : error;
  });
  try {
    // The mark is first: without it, a later run does not know what a killed one left behind.
    await run(own, [...made, ...createStatements(engine, tables)]);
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
    send: (statement) => run(own, [statement]),
  };
}

// Without the schemas of PostgreSQL itself. It keeps a type of its own (`c`) in the list of tables.
const ofSomebody = "nspname <> 'information_schema' AND nspname NOT LIKE 'pg\\_%'";
const contents = {
  postgres: `SELECT 1 AS found FROM pg_class JOIN pg_namespace n ON n.oid = relnamespace WHERE relkind <> 'c' AND ${ofSomebody}
    UNION ALL SELECT 1 FROM pg_proc JOIN pg_namespace n ON n.oid = pronamespace WHERE ${ofSomebody} LIMIT 1`,
  mariadb: `SELECT 1 AS found FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    UNION ALL SELECT 1 FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE() LIMIT 1`,
};

/** Without a table, a view or a routine, in any schema. It only reads. */
export async function isEmptyDatabase(options: DatabaseOptions): Promise<boolean> {
  return (await run(options, [contents[options.engine]])).length === 0;
}

const nameOfRun = /^check_[0-9a-f]{16}$/;
const old = {
  postgres: {
    names: "SELECT datname AS name FROM pg_database",
    // Somebody may hold the table, and without a limit this would wait for them.
    mark: [
      "SET lock_timeout = '1s'",
      "SELECT 1 AS old FROM sys_test HAVING count(*) = 1 AND max(made_at) < now() - interval '24 hours'",
    ],
  },
  mariadb: {
    names: "SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA",
    mark: [
      "SET lock_wait_timeout = 1",
      "SELECT 1 AS old FROM sys_test HAVING COUNT(*) = 1 AND MAX(made_at) < UTC_TIMESTAMP(3) - INTERVAL 24 HOUR",
    ],
  },
};

/** Removes what killed runs left on this server, when it is older than 24 hours by the clock of the server. */
export async function removeOldTestDatabases(options: DatabaseOptions): Promise<void> {
  const { names, mark } = old[options.engine];
  for (const { name } of await run(options, [names])) {
    if (typeof name !== "string" || !nameOfRun.test(name) || name === options.name) {
      continue;
    }
    try {
      if ((await run({ ...options, name }, mark)).length === 1) {
        await removeDatabase(options, name);
      }
    } catch {
      // It has no mark, somebody holds it, or another run removes it now. A later run looks at it again.
    }
  }
}

const isOfRun = {
  postgres: "SELECT 1 AS found FROM pg_catalog.pg_tables WHERE schemaname = 'public' AND tablename = 'sys_test'",
  mariadb:
    "SELECT 1 AS found FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sys_test'",
};

/**
 * Removes at once what a process with this mark left behind, also when a transaction in it is still open. Call it when
 * the process has ended. If one cannot be removed, it goes on with the others and then fails.
 */
export async function removeTestDatabasesOf(options: DatabaseOptions, mark: string): Promise<void> {
  const start = `check_${checkedMark(mark)}`;
  const failures: unknown[] = [];
  for (const { name } of await run(options, [old[options.engine].names])) {
    if (typeof name !== "string" || !name.startsWith(start) || !nameOfRun.test(name) || name === options.name) {
      continue;
    }
    try {
      if ((await run({ ...options, name }, [isOfRun[options.engine]])).length === 1) {
        await dropDatabase(options, name);
      }
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw failures[0];
  }
}
