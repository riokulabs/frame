// Gives a test a database with the tables of its model, on the server that test:db started. It runs each file once for
// each server, and one that ends in `.both.db-test.ts` only once: there, nothing depends on the server.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const { TEST_DATABASE: one, APP_TEST_SETUPS_FILE: list } = process.env;
/** A test that runs once gets a list of both servers, and takes the first one. */
const [server = assert.fail("Run this test with: node --run test:db")]: readonly {
  readonly engine: Engine;
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
}[] = one !== undefined ? [JSON.parse(one)] : list !== undefined ? JSON.parse(readFileSync(list, "utf8")) : [];

export const { engine } = server;
/** `test` for one in which nothing depends on the server, in a file whose other tests run on both. */
export const onceOf = (test: (title: string, run: (t: TestContext) => Promise<void>) => unknown) =>
  engine === "postgres" ? test : () => {};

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
