// Gives a test an empty database with the tables of the framework, on the server that test:db started.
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

const model: Model = {
  ...{ format: 1, hash: `sha256:${"0".repeat(64)}`, collections: [] },
  core: [{ owner: "core", id: "col_member", name: "core.member", scope: "workspace", pointedAtBy: [] }],
};

/** Closed and removed after the test. `closing` takes what has to be closed before the database goes. */
export async function openDesk(t: TestContext) {
  const { host, port, user, password } = server;
  const options: DatabaseOptions = {
    ...{ engine, host, port, user, tls: false, password: { reveal: () => password } },
    name: engine === "postgres" ? "postgres" : "mysql",
  };
  const built = tablesOf(engine, model);
  assert.ok(built.ok, JSON.stringify(built));
  const closing: (() => Promise<void>)[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(closing.map((close) => close())));
  const { name, remove } = await makeTestDatabase(options, built.tables);
  t.after(remove);
  const own: DatabaseOptions = { ...options, name, max: 10, keyOf: keyOf(built.tables) };
  const database = await openDatabase(own);
  closing.push(() => database.close(AbortSignal.timeout(2000)));
  return { database, tables: built.tables, options: own, closing };
}
