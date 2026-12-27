// Gives a test an empty database of its own, on the server that test:db started. It runs each file once for each
// server, and one that ends in `.both.db-test.ts` only once: there, nothing depends on the server.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { createConnection } from "mariadb";
import pg from "pg";
import type { DatabaseOptions, Engine } from "../../src/connect/connect.ts";

interface Server {
  readonly engine: Engine;
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
}

const { TEST_DATABASE: one, APP_TEST_SETUPS_FILE: list } = process.env;
/** A test that runs once gets a list of both servers, and takes the first one. */
const [server = assert.fail("Run this test with: node --run test:db")]: readonly Server[] =
  one !== undefined ? [JSON.parse(one)] : list !== undefined ? JSON.parse(readFileSync(list, "utf8")) : [];

/** The one of this run. */
export const engines: readonly Engine[] = [server.engine];
/** `test` for one in which nothing depends on the server, in a file whose other tests run on both. */
export const onceOf = (test: (title: string, run: (t: TestContext) => Promise<void>) => unknown) =>
  server.engine === "postgres" ? test : () => {};

/** Runs a statement as the owner of the server, past the code under test, and gives its rows. */
async function asOwner(engine: Engine, statement: string): Promise<readonly { count?: unknown }[]> {
  const { host, port, user, password } = server;
  if (engine === "postgres") {
    const client = new pg.Client({ host, port, user, password, database: "postgres" });
    await client.connect();
    const { rows } = await client.query(statement).finally(() => client.end());
    return rows;
  }
  const connection = await createConnection({ host, port, user, password });
  return connection.query(statement).finally(() => connection.end());
}

/**
 * `settings` stands behind CREATE DATABASE. The database is dropped after the test. PostgreSQL refuses that as long as
 * somebody is connected, so a test also fails when the code under test leaves a connection open.
 */
export async function emptyDatabase(t: TestContext, engine: Engine, settings = ""): Promise<DatabaseOptions> {
  const name = `test_${randomBytes(8).toString("hex")}`;
  await asOwner(engine, `CREATE DATABASE ${name} ${settings}`);
  t.after(() => asOwner(engine, `DROP DATABASE ${name}`));
  const { host, port, user, password } = server;
  return { engine, host, port, user, name, password: { reveal: () => password }, tls: false };
}
