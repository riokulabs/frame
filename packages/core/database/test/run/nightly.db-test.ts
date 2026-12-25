// A running app makes the months of the history itself, and says when it cannot.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type DatabaseOptions, type Engine, openDatabase } from "../../src/connect/connect.ts";
import { type NightProblem, startNightlyWork } from "../../src/run/nightly.ts";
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
const quick = {
  pausesMs: Array.from({ length: 20 }, () => 50),
  untilNextMs: () => 100,
  ...{ againMs: 100, patienceMs: 3_600_000, sayMs: 100 },
};

for (const engine of engines) {
  test(`${engine}: four servers that start while somebody reads the history make each missing month once, and none complains`, async (t) => {
    const { database } = await withMonths(t, engine, 2);
    const told: NightProblem[] = [];
    // It reads for longer than one try waits. The next night is far away, so they have to try again.
    const reader = await openDatabase(database);
    const isRead = Promise.withResolvers<void>();
    const reading = reader.read(acme, async ({ build, rows }) => {
      await rows(build.selectFrom("sys_commit").select("id").where("workspace_id", "=", acme), { id: "id" });
      isRead.resolve();
      await pause(1500);
    });
    await isRead.promise;
    const night = { ...quick, untilNextMs: () => 3_600_000, againMs: 3_600_000 };
    const servers = await Promise.all([1, 2, 3, 4].map(() => openDatabase({ ...database, max: 2 })));
    const kept = servers.map((server) => startNightlyWork(server, (problem) => told.push(problem), night));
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

  test(`${engine}: with too few months ahead it says so again and again, changes go on, and they move once a month can be made`, async (t) => {
    const { database, migrate } = await withMonths(t, engine, 1);
    await askServer(database, "DROP PROCEDURE sys_add_month");
    const told: NightProblem[] = [];
    const server = await openDatabase({ ...database, max: 2 });
    const kept = startNightlyWork(server, (problem) => told.push(problem), quick);
    try {
      await until("it was said twice", () => told.length >= 2);
      assert.deepEqual(told[0], { work: "months", reason: "other", code: "database.failed", months: 1 });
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

  test(`${engine}: a table that is held for too long is said after some days, and the other tables get their months`, async (t) => {
    const { database } = await withMonths(t, engine, 4);
    const told: NightProblem[] = [];
    const reader = await openDatabase(database);
    const isRead = Promise.withResolvers<void>();
    const letGo = Promise.withResolvers<void>();
    const reading = reader.read(acme, async ({ build, rows }) => {
      await rows(build.selectFrom("sys_commit").select("id").where("workspace_id", "=", acme), { id: "id" });
      isRead.resolve();
      await letGo.promise;
    });
    await isRead.promise;
    const server = await openDatabase({ ...database, max: 2 });
    // A "night" fails after a second or a little more. Only then the patience begins, so this is said after a few of them.
    // The next night and the next time to say it are far away: only the tries after a failed night come soon.
    const limits = { ...quick, pausesMs: [], patienceMs: 1500, untilNextMs: () => 3_600_000, sayMs: 3_600_000 };
    const began = performance.now();
    const nightly = startNightlyWork(server, (problem) => told.push(problem), limits);
    try {
      await until("it was said", () => told.length > 0);
      assert.ok(performance.now() - began >= 2500, "not at once: four months are ahead");
      assert.deepEqual(told[0], { work: "months", reason: "held", code: "database.failed", months: 4 });
      assert.deepEqual(await monthsIn(database, "sys_change"), wholeYear);
      await pause(3000); // It fails a few more times.
      assert.equal(told.length, 1, "said once, and not after each try");
      letGo.resolve();
      await until("every month", async () => (await monthsIn(database, "sys_commit")).length === wholeYear.length);
    } finally {
      letGo.resolve();
      await reading;
      await nightly.stop();
      await Promise.all([reader.close(), server.close()]);
    }
  });
  test(`${engine}: an account without the right says that, and not that something else went wrong`, async (t) => {
    const { database } = await withMonths(t, engine, 5);
    const user = `app_${randomBytes(5).toString("hex")}`;
    const account = engine === "postgres" ? user : `'${user}'@'%'`;
    const secret = "only-for-this-test";
    await askServer(
      database,
      engine === "postgres"
        ? `CREATE ROLE ${account} LOGIN PASSWORD '${secret}'`
        : `CREATE USER ${account} IDENTIFIED BY '${secret}'`,
      `GRANT SELECT ON sys_commit TO ${account}`, // MariaDB lets nobody in who may do nothing.
    );
    const elsewhere = { ...database, name: engine === "postgres" ? "postgres" : "mysql" };
    t.after(() => askServer(elsewhere, `DROP ${engine === "postgres" ? "ROLE" : "USER"} ${account}`));
    const told: NightProblem[] = [];
    const server = await openDatabase({ ...database, user, password: { reveal: () => secret } });
    const nightly = startNightlyWork(server, (problem) => told.push(problem), { ...quick, patienceMs: 0 });
    try {
      await until("it was said", () => told.some(({ work }) => work === "old_keys"));
    } finally {
      await nightly.stop();
      await server.close();
    }
    const said = told.find(({ work }) => work === "old_keys");
    assert.deepEqual(said, { work: "old_keys", reason: "not_allowed", code: "database.failed" });
  });
}
