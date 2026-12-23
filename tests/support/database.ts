// A database for one test, with the tables of a model, on the server that test:db started.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { type DatabaseOptions, keyOf, makeTestDatabase, openDatabase, tablesOf } from "@unpublished/database";
import type { Model } from "@unpublished/schema";

type Server = Pick<DatabaseOptions, "engine" | "host" | "port" | "user"> & { readonly password: string };

/** It has few connections, so that calls at the same time have to share them. */
export async function openFor(t: TestContext, model: Model) {
  const text = process.env["TEST_DATABASE"] ?? assert.fail("Run this test with: node --run test:db");
  const { password, ...server }: Server = JSON.parse(text);
  const setup = { ...server, tls: false as const, password: { reveal: () => password } };
  const outcome = tablesOf(server.engine, model);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { tables } = outcome;
  const made = await makeTestDatabase(
    { ...setup, name: { postgres: "postgres", mariadb: "mysql" }[server.engine] },
    tables,
  );
  t.after(made.remove);
  const database = await openDatabase({ ...setup, name: made.name, max: 3, keyOf: keyOf(tables) });
  t.after(() => database.close(AbortSignal.timeout(2000)));

  /** The rows of every table, by its name. Empty ones are left out. */
  async function rowsIn(workspaceId: string): Promise<Record<string, Record<string, unknown>[]>> {
    const found: Record<string, Record<string, unknown>[]> = {};
    for (const { name, columns } of tables) {
      const shape = Object.fromEntries(columns.map((column) => [column.name, column.form]));
      if ("workspace_id" in shape) {
        const rows = await database.read(workspaceId, (session) => {
          const all = session.build.selectFrom(name).select(Object.keys(shape));
          return session.rows(all.where("workspace_id", "=", workspaceId), shape);
        });
        Object.assign(found, rows.length > 0 ? { [name]: rows } : {});
      }
    }
    return found;
  }
  return { database, tables, rowsIn };
}
