// A running app makes the months of the history itself, and says when it cannot.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type DatabaseOptions, type Engine, openDatabase } from "../../src/connect/connect.ts";
import { type FewMonths, keepMonths } from "../../src/run/keep-months.ts";
import { expand } from "../../src/run/run.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf } from "../support/history.ts";
import { until } from "../support/stopped-runs.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const splitTables = ["sys_commit", "sys_change", "sys_change_values", "sys_change_large"];
/** The first day of a month, so many months from now. */
const month = (from: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + from, 1)).toISOString().slice(0, 10);
};
const partOf = (from: number) => month(from).slice(0, 7).replace("-", "");
const wholeYear = Array.from({ length: 7 }, (_, ahead) => partOf(ahead));

async function monthsIn(database: DatabaseOptions, table: string): Promise<readonly string[]> {
  const rows = await askServer(
    database,
    database.engine === "postgres"
      ? `SELECT inhrelid::regclass::text AS part FROM pg_inherits WHERE inhparent = '${table}'::regclass`
      : `SELECT partition_name AS part FROM information_schema.partitions
         WHERE table_schema = DATABASE() AND table_name = '${table}'`,
  );
  return rows
    .map(({ part }) => String(part).slice(-6))
    .filter((part) => /^\d{6}$/.test(part))
    .toSorted();
}

/** A database whose months end after so many, as if nobody had made any since. */
async function withMonths(t: TestContext, engine: Engine, ahead: number) {
  const database = await emptyDatabase(t, engine);
  const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
  const migrate = async () => assert.ok((await expand({ database, history })).ok);
  await migrate();
  const gone = wholeYear.slice(ahead + 1);
  const drop = (table: string) =>
    engine === "postgres"
      ? gone.map((part) => `DROP TABLE ${table}_${part}`)
      : [`ALTER TABLE ${table} DROP PARTITION ${gone.map((part) => `p${part}`).join(", ")}`];
  await askServer(database, ...splitTables.flatMap(drop));
  return { database, migrate };
}
const quick = { pausesMs: Array.from({ length: 20 }, () => 50), untilNextMs: () => 100 };

for (const engine of engines) {
  test(`${engine}: four servers that start while somebody reads the history make each missing month once, and none complains`, async (t) => {
    const { database } = await withMonths(t, engine, 2);
    const told: FewMonths[] = [];
    // It reads for longer than one try waits. The next night is far away, so they have to try again.
    const reader = await openDatabase(database);
    const isRead = Promise.withResolvers<void>();
    const reading = reader.read(acme, async ({ build, rows }) => {
      await rows(build.selectFrom("sys_commit").select("id").where("workspace_id", "=", acme), { id: "id" });
      isRead.resolve();
      await pause(1500);
    });
    await isRead.promise;
    const night = { ...quick, untilNextMs: () => 3_600_000 };
    const servers = await Promise.all([1, 2, 3, 4].map(() => openDatabase({ ...database, max: 2 })));
    const kept = servers.map((server) => keepMonths(server, (few) => told.push(few), night));
    try {
      await reading;
      await until("every month", async () => {
        const all = await Promise.all(splitTables.map((table) => monthsIn(database, table)));
        return all.every((parts) => parts.length === wholeYear.length);
      });
    } finally {
      await Promise.all(kept.map(({ stop }) => stop()));
      await Promise.all([reader, ...servers].map((server) => server.close()));
    }
    for (const table of splitTables) {
      assert.deepEqual(await monthsIn(database, table), wholeYear, table);
    }
    assert.deepEqual(told, []);
  });

  test(`${engine}: with too few months ahead it says so each night, changes go on, and they move once a month can be made`, async (t) => {
    const { database, migrate } = await withMonths(t, engine, 1);
    await askServer(database, "DROP PROCEDURE sys_add_month");
    const told: FewMonths[] = [];
    const server = await openDatabase({ ...database, max: 2 });
    const kept = keepMonths(server, (few) => told.push(few), quick);
    try {
      await until("it was said twice", () => told.length >= 2);
      assert.deepEqual(told[0], { months: 1, code: "database.failed" });
      await askServer(
        database,
        `INSERT INTO sys_commit (workspace_id, id, at, action, cause, parts, events, form)
         VALUES ('${acme}', '${idOf(1)}', '${month(3)} 12:00:00', 'ticket.create', 'request', '[]', '[]', 1)`,
      );
      // It makes the procedure again, and leaves the months to nobody: this run makes them too, or the app does.
      await migrate();
      await until("every month", async () => (await monthsIn(database, "sys_commit")).length === wholeYear.length);
    } finally {
      await kept.stop();
      await server.close();
    }
    const place = engine === "postgres" ? `sys_commit_${partOf(3)}` : `sys_commit PARTITION (p${partOf(3)})`;
    const [row] = await askServer(database, `SELECT COUNT(*) AS n FROM ${place}`);
    assert.equal(Number(row?.["n"]), 1);
  });
}
