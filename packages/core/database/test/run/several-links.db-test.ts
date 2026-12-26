// The table of a field that points to several records, on a server. No migration file can describe one yet, so these tests
// run the statements of the steps by themselves.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type DatabaseOptions, type Engine, openPool } from "../../src/connect/connect.ts";
import { journalTables } from "../../src/run/journal.ts";
import { rightsFor } from "../../src/run/rights.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { realModel } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { hiddenIn } from "../support/hidden-fields.ts";
import { expected, withSameKeys } from "../support/history.ts";
import { recordsOf } from "../support/records.ts";
import { device, devices, ofDevices, ofRooms, rooms, service } from "../support/several-links.ts";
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

  test(`${engine}: once the field is removed or its plugin disabled, its links stay and hold nothing back`, async (t) => {
    const { database, link, links, tables, migrate, remove } = await start(t, engine, both);
    await link(acme, 1, 1);
    await link(acme, 1, 1, ofRooms);
    const withoutField: State = { model: [device, service(rooms)] };
    const withoutPlugin: State = { model: [device, service()], hiddenFields: hiddenIn(service(), rooms) };
    await migrate(both, withoutField);
    assert.deepEqual(await tables(), await wanted(t, both, ofDevices));
    await migrate(withoutField, withoutPlugin);
    assert.deepEqual(await tables(), await wanted(t, both, ofDevices, ofRooms));

    await remove("device", acme, 1);
    await remove("service", acme, 1);
    const kept = [[idOf(1), idOf(1)]];
    assert.deepEqual([await links(), await links(ofRooms)], [kept, kept]);
    // Before the plugin gets its keys back, a search names the service of each link that has lost an end.
    const back = stepsFor(engine, withoutPlugin, migrationOf(withoutPlugin, withoutField)).contract;
    const searches = back.flatMap((step) => (step.kind === "find" ? [step.sql] : []));
    const lost = [{ workspace_id: acme, id: idOf(1) }];
    assert.deepEqual(await Promise.all(searches.map((text) => askServer(database, text))), [lost, lost]);
    await migrate(both, withoutField, "contract");
    assert.deepEqual(await tables(), await wanted(t, withoutField, ofRooms));
  });

  test(`${engine}: (S) the account of the app reads, adds and removes links, and changes neither one nor the table`, async (t) => {
    const { database, link } = await start(t, engine, both);
    await link(acme, 1, 1);
    const user = `links_${process.pid}_${Date.now().toString(36)}`;
    const [name, secret] = [engine === "postgres" ? `"${user}"` : `'${user}'@'%'`, "only-for-this-test"];
    await askServer(
      database,
      engine === "postgres"
        ? `CREATE ROLE ${name} LOGIN PASSWORD '${secret}'`
        : `CREATE USER ${name} IDENTIFIED BY '${secret}'`,
    );
    const elsewhere = { ...database, name: engine === "postgres" ? "postgres" : "mysql" };
    t.after(() => askServer(elsewhere, `DROP ${engine === "postgres" ? "ROLE" : "USER"} ${name}`));
    const pool = await openPool({ ...database, max: 1 });
    await pool
      .use(async ({ query }) => rightsFor(engine, { user })(query, [ofDevices]))
      .finally(() => pool.close(AbortSignal.timeout(2000)));

    const app = { ...database, user, password: { reveal: () => secret } };
    const own = linksOf(app);
    await own.link(acme, 1, 2);
    assert.equal((await own.links()).length, 2);
    await askServer(app, `DELETE FROM ${ofDevices} WHERE target = '${idOf(2)}'`);
    for (const statement of [
      `UPDATE ${ofDevices} SET target = '${idOf(2)}'`,
      `DROP TABLE ${ofDevices}`,
      "SELECT id FROM service",
    ]) {
      await assert.rejects(askServer(app, statement), { name: "DatabaseError" }, statement);
    }
    assert.deepEqual(await own.links(), [[idOf(1), idOf(1)]]);
  });
}
