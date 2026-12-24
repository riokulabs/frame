// Gives a test a database with the tables of its model, on the server that test:db started. It runs each file once for
// each server.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import {
  type DatabaseOptions,
  type Engine,
  keyOf,
  makeTestDatabase,
  openDatabase,
  tablesOf,
} from "@unpublished/database";
import type { Model } from "@unpublished/schema";

const { TEST_DATABASE: text } = process.env;
if (text === undefined) {
  throw new Error("TEST_DATABASE is missing. Run these tests with: node --run test:db");
}
const server: { engine: Engine; host: string; port: number; user: string; password: string } = JSON.parse(text);

export const { engine } = server;

/** Closed and removed after the test. Without foreign keys, a record can also point to one that is gone. */
export async function databaseFor(t: TestContext, model: Model, { foreignKeys = true } = {}) {
  const { host, port, user, password } = server;
  const options: DatabaseOptions = {
    ...{ engine, host, port, user, tls: false, password: { reveal: () => password } },
    name: engine === "postgres" ? "postgres" : "mysql",
  };
  const built = tablesOf(engine, model);
  assert.ok(built.ok, JSON.stringify(built));
  const tables = built.tables.map((table) => ({
    ...table,
    keys: table.keys.filter(({ kind }) => foreignKeys || kind !== "fk"),
  }));
  const { name, remove, ...asked } = await makeTestDatabase(options, tables);
  t.after(remove);
  const own: DatabaseOptions = { ...options, name, max: 2, keyOf: keyOf(built.tables) };
  const database = await openDatabase(own);
  t.after(() => database.close(AbortSignal.timeout(2000)));
  return { database, tables: built.tables, options: own, ...asked };
}
