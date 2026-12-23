// Gives a test the tables of a model on the server that test:db started, and writes to them past the framework.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { Collection } from "@unpublished/schema";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import { createStatements, quoted, tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase } from "./empty-database.ts";

export const acme = "019b0000-0000-7000-8000-00000000000a";
export const birch = "019b0000-0000-7000-8000-00000000000b";
/** The ID of a record, made of a small number. */
export const idOf = (number: number) => `019b0000-0000-7000-8000-${String(number).padStart(12, "0")}`;

type Values = Readonly<Record<string, unknown>>;

/** An empty database with one connection. */
export async function makeDesk(t: TestContext, engine: Engine) {
  let pool: Pool | undefined;
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => pool?.close(AbortSignal.timeout(2000)));
  const open = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
  pool = open;

  const ask = (text: string, values: readonly unknown[] = []) =>
    open.use(async ({ query }) => (await query(text, values)).rows.map((row) => ({ ...row })));
  const create = async (...collections: Collection[]) => {
    const built = tablesOf(engine, modelOf(...collections));
    assert.ok(built.ok, "the collections are refused");
    for (const statement of createStatements(engine, built.tables)) {
      await ask(statement);
    }
    return built.tables;
  };
  /** Only these columns stand in the statement. */
  const write = async (table: string, values: Values) => {
    const names = Object.keys(values).map((name) => quoted(engine, name));
    const places = names.map((_, index) => (engine === "postgres" ? `$${index + 1}` : "?"));
    const text = `INSERT INTO ${quoted(engine, table)} (${names.join(", ")}) VALUES (${places.join(", ")})`;
    await ask(text, Object.values(values));
  };
  /** A record with the columns that every collection has, and `values`. */
  const add = (table: string, workspace: string, number: number, values: Values = {}) =>
    write(table, {
      ...{ workspace_id: workspace, id: idOf(number), version: 1, edit_version: 1 },
      ...{ created_at: "2026-12-23 10:00:00", updated_at: "2026-12-23 10:00:00" },
      ...values,
    });
  return { ask, create, write, add };
}
