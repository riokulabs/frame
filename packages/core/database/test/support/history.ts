// Finished migrations of a few models, and what running them left on the server.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Collection } from "@unpublished/schema";
import type { DatabaseOptions, Engine } from "../../src/connect/connect.ts";
import { hashOfMigration } from "../../src/plan/migration.ts";
import {
  type Answers,
  finishMigration,
  type History,
  type Migration,
  planMigration,
  readHistory,
} from "../../src/plan/plan.ts";
import { journalTables } from "../../src/run/journal.ts";
import { expand } from "../../src/run/run.ts";
import { createStatements, type Table, tablesOf } from "../../src/tables/tables.ts";
import { realModel } from "../fixtures/real-model.ts";
import { emptyDatabase } from "./empty-database.ts";
import { recordsOf } from "./records.ts";
import { askServer, tablesOnServer } from "./tables-on-server.ts";

export type Plan = readonly [collections: readonly Collection[], packages: Record<string, string>, answers?: Answers];

/** Each plan is one finished migration. */
export async function historyOf(t: TestContext, ...some: readonly Plan[]): Promise<History> {
  const folder = await mkdtemp(join(tmpdir(), "history-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const [collections, packages, answers] of some) {
    const planned = await planMigration(folder, realModel(...collections), packages, answers);
    assert.ok(planned.ok, JSON.stringify(planned));
    assert.ok((await finishMigration(folder, { slug: "step" })).ok);
  }
  const read = await readHistory(folder);
  assert.ok(read.ok);
  return read.history;
}

/** Changes the last migration, and gives it the hash that fits. */
export function forged(history: History, change: (content: string) => string): History {
  const last = history.finished.at(-1);
  assert.ok(last);
  const content = JSON.parse(change(JSON.stringify(last.migration))) as Migration;
  assert.notDeepEqual(content, last.migration);
  const migration = { ...content, hash: hashOfMigration(content) };
  return { finished: [...history.finished.slice(0, -1), { name: last.name, migration }] };
}

/**
 * What has to be there, made without a run: these collections under their first names, and the journal. `withoutKeys` are
 * tables, or columns such as `ticket.team_id`, that have no foreign key.
 */
export async function expected(
  t: TestContext,
  engine: Engine,
  collections: readonly Collection[],
  ...withoutKeys: readonly string[]
) {
  const options = await emptyDatabase(t, engine);
  const built = tablesOf(engine, realModel(...collections));
  assert.ok(built.ok);
  const isWithout = (table: string, column = "") =>
    withoutKeys.includes(table) || withoutKeys.includes(`${table}.${column}`);
  const tables = built.tables.map(
    (table): Table => ({
      ...table,
      keys: table.keys.filter(({ kind, columns }) => kind !== "fk" || !isWithout(table.name, columns[1])),
    }),
  );
  await askServer(options, ...createStatements(engine, [...tables, ...journalTables(engine)]));
  return tablesOnServer(options);
}

/**
 * MariaDB writes `NO ACTION` for a key that it added without copying the table, and nothing for one that it made
 * otherwise. Both are asked for as `RESTRICT`, and both refuse the deletion at once.
 */
export const withSameKeys = (tables: Readonly<Record<string, readonly string[]>>) =>
  Object.fromEntries(
    Object.entries(tables).map(([name, some]) => [name, some.map((line) => line.replace(/ ON DELETE NO ACTION$/, ""))]),
  );

export const journalOn = (options: DatabaseOptions) =>
  askServer(
    options,
    "SELECT name, part, step, finished_at IS NOT NULL AS finished FROM sys_migration ORDER BY name, part, step",
  );
export const outcomeOf = async (work: ReturnType<typeof expand>) => {
  const outcome = await work;
  return outcome.ok ? outcome.done : outcome.problems.map(({ code }) => code);
};
export const namesOf = ({ finished }: History) => finished.map(({ name }) => name);
/** As a run that was killed long ago leaves it. */
export const letLeaseEnd = "UPDATE sys_migration_lease SET expires_at = '2026-01-01 00:00:00'";

/** A database after the first of these plans, and the history with all of them. */
export async function start(t: TestContext, engine: Engine, first: Plan, ...later: Plan[]) {
  return startWith(t, engine, await historyOf(t, first, ...later));
}
/** The same for a history that is there already, so that two databases can have the same one. */
export async function startWith(t: TestContext, engine: Engine, history: History) {
  const database = await emptyDatabase(t, engine);
  const [one] = history.finished;
  assert.ok(one);
  assert.deepEqual(await outcomeOf(expand({ database, history: { finished: [one] } })), [one.name]);
  return { database, history, ...recordsOf(database) };
}
