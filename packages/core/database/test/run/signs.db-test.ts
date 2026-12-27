// What a running process says of itself on a real server, also while its pool is full, its database is away or it slept.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Database, type DatabaseOptions, type Engine, openDatabase, poolOf } from "../../src/connect/connect.ts";
import type { History, Migration } from "../../src/plan/plan.ts";
import { announce, withdraw } from "../../src/run/fits.ts";
import { endForm } from "../../src/run/form.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { type SignLimits, startSigns, usualSignLimits } from "../../src/run/signs.ts";
import { workspaceTable } from "../../src/tables/system.ts";
import { createStatements, directoryTables } from "../../src/tables/tables.ts";
import { emptyDatabase, engines, onceOf } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const once = onceOf(test);

const hash = `sha256:${"1".repeat(64)}`;
const history: History = { finished: [{ name: "20260101000000-step", migration: { hash } as Migration }] };
const processId = idOf(1);
const often: SignLimits = { ...usualSignLimits, everyMs: 50, answerMs: 1000 };
const long = "2020-01-01 00:00:00";

/** Opened through a proxy, with a row that is very old, so each sign can be seen. */
async function running(t: TestContext, engine: Engine, max = 2) {
  let database: Database | undefined;
  t.after(() => database?.close(AbortSignal.timeout(1000)));
  const direct = await emptyDatabase(t, engine);
  const proxy = await proxyTo(t, direct);
  database = await openDatabase({ ...proxy.options, max });
  await onServer(poolOf(database), engine, async (query) => {
    await makeJournal(query, engine);
    await endForm(query);
  });
  await announce(database, history, processId);
  await makeOld(direct);
  const failures: string[] = [];
  const options = { history, processId, onFailure: (code: string) => failures.push(code) };
  return { direct, proxy, database, options, failures };
}
const makeOld = (options: DatabaseOptions) => askServer(options, `UPDATE sys_process SET seen_at = '${long}'`);
const signsOn = async (options: DatabaseOptions) =>
  Number((await askServer(options, `SELECT count(*) AS n FROM sys_process WHERE seen_at > '${long}'`))[0]?.["n"]);
async function until(isTrue: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const end = performance.now() + 8000;
  while (!(await isTrue())) {
    assert.ok(performance.now() < end, what);
    await new Promise((go) => setTimeout(go, 20));
  }
}
const contractNewer = (options: DatabaseOptions) => {
  const at = "'2026-01-01 00:00:00'";
  return askServer(
    options,
    `INSERT INTO sys_migration (migration, part, step, name, started_at, finished_at)
      VALUES ('sha256:${"2".repeat(64)}', 'contract', 'end', '20260102000000-step', ${at}, ${at})`,
  );
};
const ask = (database: Database) => database.read(acme, async () => "answered");
const refused = { code: "database.unavailable" };

for (const engine of engines) {
  test(`${engine}: (S) a release that became too old is reported once, and no call reaches the database, nor that of the companies`, async (t) => {
    let control: Database | undefined;
    t.after(() => control?.close(AbortSignal.timeout(1000)));
    const { direct, database, options } = await running(t, engine);
    control = await openDatabase({ ...(await emptyDatabase(t, engine)), max: 1 });
    // As with many companies: they are beside the records, and their list is not. That is no reason to stop.
    await askServer(
      direct,
      ...createStatements(engine, [...directoryTables(engine), workspaceTable(engine)]),
      `INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES ('${acme}', 'active', 1)`,
    );
    const about = { release: "1", role: "web", name: "web-1" } as const;
    const signs = startSigns(database, { ...options, control, about }, often);
    const problems: string[] = [];
    signs.checkRelease(({ code }) => problems.push(code));
    const connections = async () => Number((await askServer(direct, "SELECT * FROM sys_process"))[0]?.["connections"]);
    await until(async () => (await connections()) === 5, "Both databases count: 2 and 1, and one beside each.");
    for (const each of [database, control]) {
      assert.equal(await ask(each), "answered");
    }
    for (const _ of ["one sign", "another one, so the first has ended"]) {
      await makeOld(direct);
      await until(async () => (await signsOn(direct)) === 1, "No sign came.");
    }
    assert.deepEqual(problems, []);
    await contractNewer(direct);
    await until(() => problems.length > 0, "It was not reported.");
    for (const each of [database, control]) {
      await assert.rejects(ask(each), refused);
    }
    await new Promise((go) => setTimeout(go, 200));
    assert.deepEqual(problems, ["migration.release_too_old"]);
    await signs.stop();
    await withdraw(database, processId);
    assert.deepEqual(await askServer(direct, "SELECT id FROM sys_process"), []);
  });

  once(`${engine}: (S) a process that slept asks about its release before its next call`, async (t) => {
    const { direct, database, options } = await running(t, engine);
    const signs = startSigns(database, options, { ...usualSignLimits, silentMs: 300 });
    const problems: string[] = [];
    signs.checkRelease(({ code }) => problems.push(code));
    const sleep = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    sleep();
    assert.equal(await ask(database), "answered");
    assert.equal(await signsOn(direct), 1);
    await contractNewer(direct);
    sleep();
    await assert.rejects(ask(database), refused);
    assert.deepEqual(problems, ["migration.release_too_old"]);
    await signs.stop();
  });
}
