// Makes and removes a database for a test (RFC 33 rules 4 and 5). It stands here because only this package may use a
// driver. Nothing takes the name of a database to remove, so no other one can be meant by mistake.
import { randomBytes } from "node:crypto";
import { type DatabaseOptions, openPool } from "./connect/connect.ts";
import { createStatements, type Table } from "./tables/tables.ts";

export interface TestDatabase {
  readonly name: string;
  /** Also with connections that somebody left open. A second time does nothing. */
  remove(): Promise<void>;
}

const statements = {
  postgres: {
    // `template1` may have another encoding, and nobody can copy it while somebody else is connected to it.
    make: (name: string) => `CREATE DATABASE ${name} ENCODING 'UTF8' LOCALE 'C' TEMPLATE template0`,
    remove: (name: string) => `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`,
    mark: ["CREATE TABLE sys_test (made_at timestamptz(3) NOT NULL)", "INSERT INTO sys_test VALUES (now())"],
  },
  mariadb: {
    make: (name: string) => `CREATE DATABASE ${name}`,
    remove: (name: string) => `DROP DATABASE IF EXISTS ${name}`,
    mark: ["CREATE TABLE sys_test (made_at datetime(3) NOT NULL)", "INSERT INTO sys_test VALUES (UTC_TIMESTAMP(3))"],
  },
};

async function run(options: DatabaseOptions, texts: readonly string[]): Promise<void> {
  const pool = await openPool({ ...options, max: 1 });
  try {
    await pool.use(async (connection) => {
      for (const text of texts) {
        await connection.query(text, []);
      }
    });
  } finally {
    await pool.close();
  }
}

/** `options` name the database of the setup, where nothing is written. The new one stands beside it. */
export async function makeTestDatabase(options: DatabaseOptions, tables: readonly Table[] = []): Promise<TestDatabase> {
  const name = `check_${randomBytes(8).toString("hex")}`;
  const { make, remove, mark } = statements[options.engine];
  const removeIt = () => run(options, [remove(name)]);
  await run(options, [make(name)]);
  try {
    // The mark is first: without it, a later run does not know what a killed one left behind.
    await run({ ...options, name }, [...mark, ...createStatements(options.engine, tables)]);
  } catch (error) {
    // The first error says what is wrong. What cannot be removed now, a later run removes by its mark.
    await removeIt().catch(() => {});
    throw error;
  }
  return { name, remove: removeIt };
}
