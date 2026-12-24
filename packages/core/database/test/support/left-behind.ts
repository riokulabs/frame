// Databases as a killed run leaves them, and others with names like theirs.
import type { TestContext } from "node:test";
import { type DatabaseOptions, openPool } from "../../src/connect/connect.ts";
import { makeTestDatabase } from "../../src/test-database.ts";
import { emptyDatabase } from "./empty-database.ts";

type Name = DatabaseOptions["engine"];

export async function send(options: DatabaseOptions, ...texts: string[]) {
  const pool = await openPool({ ...options, max: 1 });
  try {
    return await pool.use(async ({ query }) => {
      let rows: readonly Readonly<Record<string, unknown>>[] = [];
      for (const text of texts) {
        ({ rows } = await query(text, []));
      }
      return rows;
    });
  } finally {
    await pool.close();
  }
}

const quoted = (engine: Name, name: string) => (engine === "postgres" ? `"${name}"` : `\`${name}\``);

/** By the clock of the server. */
export const before = (engine: Name, minutes: number) =>
  engine === "postgres" ? `now() - interval '${minutes} minutes'` : `UTC_TIMESTAMP(3) - INTERVAL ${minutes} MINUTE`;

export const namesOn = async (setup: DatabaseOptions) => {
  const from = { postgres: "SELECT datname AS name FROM pg_database", mariadb: "SHOW DATABASES" };
  const rows = await send(setup, from[setup.engine]);
  return rows.map((row) => String(Object.values(row)[0])).filter((name) => name.includes("check"));
};

/** An empty database. What a test makes beside it is removed after the test, and not by the code under test. */
export async function prepare(t: TestContext, engine: Name) {
  const names: string[] = [];
  const setup: DatabaseOptions = await emptyDatabase(t, engine);
  t.after(async () => {
    // The setup is gone already, so another database has to be asked.
    const main = { ...setup, name: { postgres: "postgres", mariadb: "mysql" }[engine] };
    await send(main, ...names.map((name) => `DROP DATABASE IF EXISTS ${quoted(engine, name)}`));
  });
  /** Of a process with this mark. */
  const marked = async (mark?: string) => {
    const { name } = await makeTestDatabase(setup, [], mark);
    names.push(name);
    return name;
  };
  /** As a killed run leaves it, so many minutes later. */
  const killed = async (minutes: number) => {
    const name = await marked();
    await send({ ...setup, name }, `UPDATE sys_test SET made_at = ${before(engine, minutes)}`);
    return name;
  };
  const strange = async (name: string, ...texts: string[]) => {
    names.push(name);
    await send(setup, `CREATE DATABASE ${quoted(engine, name)}`);
    await send({ ...setup, name }, ...texts);
    return name;
  };
  return { setup, marked, killed, strange };
}
