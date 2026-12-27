// Gives a test an empty database of its own, on the server that test:db started. It runs each file once for each
// server.
import { randomBytes } from "node:crypto";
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

function readServer(): Server {
  const text = process.env.TEST_DATABASE;
  if (text === undefined) {
    throw new Error("TEST_DATABASE is missing. Run these tests with: node --run test:db");
  }
  return JSON.parse(text);
}

const server = readServer();

/** The one of this run. */
export const engines: readonly Engine[] = [server.engine];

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
