// What a running process says of itself on a real server, also while its pool is full, its database is away or it slept.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type Database, type DatabaseOptions, type Engine, openDatabase, poolOf } from "../../src/connect/connect.ts";
import type { History, Migration } from "../../src/plan/plan.ts";
import { connectionsOn } from "../../src/run/connections.ts";
import { announce, announceOver, withdraw } from "../../src/run/fits.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { type SignLimits, startSigns, usualSignLimits } from "../../src/run/signs.ts";
import { workspaceTable } from "../../src/tables/system.ts";
import { createStatements, directoryTables } from "../../src/tables/tables.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const hash = `sha256:${"1".repeat(64)}`;
const history: History = { finished: [{ name: "20260101000000-step", migration: { hash } as Migration }] };
const processId = idOf(1);
const often: SignLimits = { ...usualSignLimits, everyMs: 50, answerMs: 1000 };
const long = "2020-01-01 00:00:00";
const sleeping = { postgres: "SELECT pg_sleep(2)", mariadb: "SELECT SLEEP(2)" };

/** Opened through a proxy, with a row that is very old, so each sign can be seen. */
async function running(t: TestContext, engine: Engine, max = 2) {
  let database: Database | undefined;
  t.after(() => database?.close(AbortSignal.timeout(1000)));
  const direct = await emptyDatabase(t, engine);
  const proxy = await proxyTo(t, direct);
  database = await openDatabase({ ...proxy.options, max });
  await onServer(poolOf(database), engine, (query) => makeJournal(query, engine));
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
  test(`${engine}: the sign arrives while every place of the pool is taken`, async (t) => {
    const { direct, database, options } = await running(t, engine, 1);
    let isFull = true;
    const busy = poolOf(database)
      .use((connection) => connection.query(sleeping[engine], []))
      .finally(() => {
        isFull = false;
      });
    const signs = startSigns(database, options, often);
    await until(async () => (await signsOn(direct)) === 1, "No sign came.");
    assert.equal(isFull, true, "The sign waited for a place in the pool.");
    await busy;
    await signs.stop();
  });

  test(`${engine}: a server that is away is reported once, and the row is right again after that`, async (t) => {
    const { direct, proxy, database, options, failures } = await running(t, engine);
    const signs = startSigns(database, options, { ...often, answerMs: 200 });
    for (const outage of [1, 2]) {
      proxy.plan({ at: /sys_process/, does: "hold" }); // It takes every connection, and says nothing.
      await until(() => failures.length === outage, "The outage was not reported.");
      const held = proxy.kept();
      await new Promise((go) => setTimeout(go, 700));
      assert.ok(proxy.kept() > held, "It did not try again.");
      assert.equal(failures.length, outage);
      proxy.plan(undefined);
      await makeOld(direct);
      await until(async () => (await signsOn(direct)) === 1, "No sign came after the outage.");
      await new Promise((go) => setTimeout(go, 200)); // Until the answer has arrived too.
    }
    assert.deepEqual(failures, ["database.unavailable", "database.unavailable"]);
    await signs.stop();
  });

  test(`${engine}: after a stop with a sign on its way, no row is left`, async (t) => {
    const { direct, database, options } = await running(t, engine);
    for (let round = 0; round < 100; round += 1) {
      const signs = startSigns(database, options, { ...often, everyMs: 1 });
      await new Promise((go) => setTimeout(go, 1 + (round % 5)));
      await signs.stop();
      await withdraw(database, processId);
      assert.deepEqual(await askServer(direct, "SELECT id FROM sys_process"), [], `round ${round}`);
    }
  });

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

  test(`${engine}: (S) a process that slept asks about its release before its next call`, async (t) => {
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

  test(`${engine}: (S) a process that slept while its list of companies went away writes nothing any more, and says so once`, async (t) => {
    const { direct, database, options } = await running(t, engine);
    const tables = [...directoryTables(engine), workspaceTable(engine)];
    await askServer(
      direct,
      ...createStatements(engine, tables),
      `INSERT INTO sys_directory (id, name, state, epoch, created_at) VALUES ('${acme}', 'default', 'active', 1, '${long}')`,
      `INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES ('${acme}', 'active', 1)`,
    );
    const signs = startSigns(database, options, { ...usualSignLimits, silentMs: 300 });
    const problems: string[] = [];
    signs.checkRelease(({ code }) => problems.push(code));
    const sleep = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
    let written = 0;
    const write = () =>
      database.transaction(acme, async () => {
        written += 1;
      });
    sleep();
    await write();
    await askServer(direct, "DELETE FROM sys_directory");
    sleep();
    await assert.rejects(write(), refused);
    await assert.rejects(write(), refused);
    assert.deepEqual([written, problems], [1, ["workspace.list_elsewhere"]]);
    await signs.stop();
  });

  test(`${engine}: (S) how long a process was there counts between its signs, and begins anew after an outage`, async (t) => {
    const { proxy, database, options } = await running(t, engine);
    const signs = startSigns(database, options, { ...often, everyMs: 100 });
    const is = (fits: (ms: number) => boolean) => () => fits(signs.steadyMs);
    await until(
      is((ms) => ms > 500),
      "It did not count.",
    );
    proxy.plan({ at: /sys_process/, does: "cut" });
    await until(
      is((ms) => ms === 0),
      "It still says that it was there all the time.",
    );
    proxy.plan(undefined);
    await until(
      is((ms) => ms > 0),
      "It does not count again.",
    );
    assert.ok(signs.steadyMs < 400, `${signs.steadyMs}`);
    await signs.stop();
  });

  test(`${engine}: after a long outage, a call waits no longer than for a connection, and then works again`, async (t) => {
    const { proxy, database, options } = await running(t, engine);
    const signs = startSigns(database, options, {
      ...usualSignLimits,
      silentMs: 50,
      waitMs: 300,
      answerMs: 400,
      againMs: 200,
    });
    signs.checkRelease(() => assert.fail("The release fits."));
    proxy.plan({ at: /sys_process/, does: "hold" });
    await new Promise((go) => setTimeout(go, 100));
    const began = performance.now();
    await assert.rejects(ask(database), refused);
    const took = performance.now() - began;
    assert.ok(took >= 290 && took < 2000, `${took} ms`);
    proxy.plan(undefined);
    await until(
      () =>
        ask(database).then(
          () => true,
          () => false,
        ),
      "It did not work again.",
    );
    await signs.stop();
  });

  test(`${engine}: each process says what it is, whatever its computer is called, and takes only its own row away`, async (t) => {
    const { direct, database } = await running(t, engine);
    const rows = () => askServer(direct, "SELECT * FROM sys_process ORDER BY id");
    // A release that does not know the other columns still gives its sign.
    await announce(database, history, processId);
    const [older] = await rows();
    assert.deepEqual([older?.["name"], older?.["connections"], older?.["started_at"]], [null, null, null]);
    const name = `O'Brien "büro" 🖥️\u0000\n`.repeat(30);
    const about = { release: "2.4.0", role: "web", name } as const;
    await announce(database, history, idOf(2), about);
    await announce(database, history, idOf(3), about);
    const [, second, third] = await rows();
    assert.deepEqual([second?.["release"], second?.["role"], Number(second?.["connections"])], ["2.4.0", "web", 3]); // The pool has 2.
    assert.equal([...String(second?.["name"])].length, 190);
    assert.ok(String(second?.["name"]).startsWith(`O'Brien "büro" 🖥️O'Brien`), String(second?.["name"]));
    assert.equal(second?.["name"], third?.["name"]);
    // The next sign changes what is new, and not when it began.
    await askServer(direct, `UPDATE sys_process SET started_at = '${long}'`);
    await announce(database, history, idOf(2), { ...about, release: "2.5.0" });
    const again = (await rows())[1];
    assert.equal(again?.["release"], "2.5.0");
    assert.match(new Date(String(again?.["started_at"])).toISOString(), /^2020|^2019-12-31/u);
    await withdraw(database, idOf(2));
    assert.deepEqual(
      (await rows()).map(({ id }) => id),
      [processId, idOf(3)],
    );
  });

  test(`${engine}: too many connections of all processes together are told once, and again if there are more`, async (t) => {
    const { direct, database, options } = await running(t, engine);
    const about = { release: "1", role: "web", name: "web-1" } as const;
    const told: number[] = [];
    const onManyConnections = ({ together }: { readonly together: number }) => told.push(together);
    const signs = startSigns(database, { ...options, about, onManyConnections }, often);
    t.after(() => signs.stop());
    /** Two signs begin, so the first of them has ended, and has looked at the connections of all. */
    const wholeSign = async () => {
      for (const which of ["first", "second"]) {
        await askServer(direct, `UPDATE sys_process SET seen_at = '${long}' WHERE id = '${processId}'`);
        const own = `SELECT id FROM sys_process WHERE id = '${processId}' AND seen_at > '${long}'`;
        await until(async () => (await askServer(direct, own)).length === 1, `the ${which} sign`);
      }
    };
    const access = { pool: poolOf(database), engine };
    const others = (connections: number) => announceOver(access, history, idOf(9), { ...about, connections });
    await wholeSign();
    assert.deepEqual(told, []);
    await others(1_000_000);
    await until(() => told.length > 0, "the warning");
    await wholeSign();
    assert.deepEqual(told, [1_000_003]);
    await others(2_000_000);
    await until(() => told.length > 1, "the second warning");
    // A process that is silent does not count, while its row is still there. After that, the same number is news again.
    const ago =
      engine === "postgres" ? "clock_timestamp() - interval '2 minutes'" : "UTC_TIMESTAMP(3) - INTERVAL 2 MINUTE";
    await askServer(direct, `UPDATE sys_process SET seen_at = ${ago} WHERE id = '${idOf(9)}'`);
    await wholeSign();
    assert.equal((await askServer(direct, `SELECT id FROM sys_process WHERE id = '${idOf(9)}'`)).length, 1);
    await others(1_000_000);
    await until(() => told.length > 2, "the third warning");
    assert.deepEqual(told, [1_000_003, 2_000_003, 1_000_003]);
  });

  test(`${engine}: (S) with each sign the keys for tokens are read again, and it is told once while that fails`, async (t) => {
    const { database, options, failures } = await running(t, engine);
    let [reads, isBroken] = [0, false];
    const renew = async () => {
      reads += 1;
      if (isBroken) {
        throw new Error("They cannot be read.");
      }
    };
    const told: string[] = [];
    const onKeysFailure = (code: string) => told.push(code);
    const signs = startSigns(database, { ...options, tokenKeys: { renew }, onKeysFailure }, often);
    t.after(() => signs.stop());
    await until(() => reads >= 3, "three readings");
    assert.deepEqual(told, []);
    for (const times of [1, 2]) {
      isBroken = true;
      await until(() => told.length === times, "it is told");
      const before = reads;
      await until(() => reads >= before + 3, "three more that fail");
      isBroken = false;
      await until(() => reads >= before + 5, "it works again");
    }
    assert.deepEqual([told, failures], [["system.unexpected", "system.unexpected"], []]);
  });

  test(`${engine}: the smallest limit counts, and the rights of the app's account are enough to ask for it`, async (t) => {
    const { direct, database } = await running(t, engine);
    const about = { release: "1", role: "web", name: "web-1", connections: 11 } as const;
    await announceOver({ pool: poolOf(database), engine }, history, processId, about);
    const user = `app_${randomBytes(4).toString("hex")}`;
    const secret = direct.password?.reveal() ?? "";
    const words = {
      postgres: {
        make: [`CREATE ROLE ${user} LOGIN PASSWORD '${secret}'`, `GRANT SELECT ON sys_process TO ${user}`],
        limit: `ALTER ROLE ${user} CONNECTION LIMIT 5`,
        drop: [`DROP OWNED BY ${user}`, `DROP ROLE ${user}`],
      },
      mariadb: {
        make: [`CREATE USER ${user} IDENTIFIED BY '${secret}'`, `GRANT SELECT ON sys_process TO ${user}`],
        limit: `ALTER USER ${user} WITH MAX_USER_CONNECTIONS 5`,
        drop: [`DROP USER ${user}`],
      },
    }[engine];
    /** Each time over a new connection, as after a new start. */
    const found = async () => {
      const own = await openDatabase({ ...direct, user, max: 1 });
      return connectionsOn({ pool: poolOf(own), engine }).finally(() => own.close());
    };
    await askServer(direct, ...words.make);
    try {
      // The servers of the tests have the limit that they come with. PostgreSQL keeps 3 of its 100 for others.
      assert.deepEqual(await found(), { together: 11, allowed: { postgres: 97, mariadb: 151 }[engine] });
      await askServer(direct, words.limit);
      assert.deepEqual(await found(), { together: 11, allowed: 5 });
      if (engine === "postgres") {
        await askServer(direct, `ALTER DATABASE ${direct.name} CONNECTION LIMIT 4`);
        assert.deepEqual(await found(), { together: 11, allowed: 4 });
      }
    } finally {
      await askServer(direct, ...words.drop);
    }
  });
}
