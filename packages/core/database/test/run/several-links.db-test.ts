// The table of a field that points to several records, on a server. No migration file can describe one yet, so these tests
// run the statements of the steps by themselves.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type DatabaseOptions, type Engine } from "../../src/connect/connect.ts";
import { journalTables } from "../../src/run/journal.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { realModel } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { expected, withSameKeys } from "../support/history.ts";
import { recordsOf } from "../support/records.ts";
import { device, devices, ofDevices, rooms, service } from "../support/several-links.ts";
import { migrationOf, type State, stepsFor } from "../support/steps.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const without: State = { model: [device, service()] };
const both: State = { model: [device, service(devices, rooms)] };
const noKey = { name: "DatabaseError", code: "database.reference" };

const linksOf = (database: DatabaseOptions) => ({
  link: (workspace: string, record: number, target: number, table = ofDevices) =>
    askServer(
      database,
      `INSERT INTO ${table} (workspace_id, record, target) VALUES ('${workspace}', '${idOf(record)}', '${idOf(target)}')`,
    ),
  links: async (table = ofDevices) =>
    (await askServer(database, `SELECT record, target FROM ${table} ORDER BY workspace_id, record, target`)).map(
      ({ record, target }) => [record, target],
    ),
});

/** A database with these collections. Of services and devices, acme has 1 and 2, and birch 11. */
async function start(t: TestContext, engine: Engine, { model }: State) {
  const database = await emptyDatabase(t, engine);
  const built = tablesOf(engine, realModel(...model));
  assert.ok(built.ok);
  await askServer(database, ...createStatements(engine, [...built.tables, ...journalTables(engine)]));
  const { add, remove, all } = recordsOf(database);
  for (const table of ["service", "device"]) {
    await add(table, acme, 1, { label: 1 });
    await add(table, acme, 2);
    await add(table, birch, 11);
  }
  const tables = async () => withSameKeys(await tablesOnServer(database));
  const migrate = async (before: State, after: State, part: "expand" | "contract" = "expand") => {
    for (const step of stepsFor(engine, before, migrationOf(before, after))[part]) {
      if (step.kind === "sql") {
        await askServer(database, ...step.sql);
      }
    }
  };
  return { database, remove, all, tables, migrate, ...linksOf(database) };
}

for (const engine of engines) {
  const wanted = async (t: TestContext, { model }: State, ...withoutKeys: string[]) =>
    withSameKeys(await expected(t, engine, model, ...withoutKeys));

  test(`${engine}: (S) the server refuses a link that leaves its company at either end, one to nobody, a second one, and to delete what has one`, async (t) => {
    const { link, links, all, tables, migrate, remove } = await start(t, engine, without);
    const before = [await all("service"), await all("device")];
    await migrate(without, both);
    // The records that were there are as before, and without links.
    assert.deepEqual([await all("service"), await all("device")], before);
    assert.deepEqual(await links(), []);
    assert.deepEqual(await tables(), await wanted(t, both));

    const wrong = [
      [acme, 1, 11],
      [acme, 11, 1],
      [birch, 11, 1],
      [birch, 1, 11],
      [acme, 1, 99],
      [acme, 99, 1],
    ] as const;
    for (const [workspace, record, target] of wrong) {
      await assert.rejects(link(workspace, record, target), noKey, `${record} to ${target}`);
    }
    await link(acme, 1, 1);
    await link(acme, 1, 2);
    await link(birch, 11, 11);
    await assert.rejects(link(acme, 1, 1), { code: "database.unique" });
    await assert.rejects(remove("service", acme, 1), noKey);
    await assert.rejects(remove("device", acme, 2), noKey);
    await remove("service", acme, 2);
    assert.deepEqual(await links(), [
      [idOf(1), idOf(1)],
      [idOf(1), idOf(2)],
      [idOf(11), idOf(11)],
    ]);
  });
}
