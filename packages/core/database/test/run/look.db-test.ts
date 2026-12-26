// Whether the databases of an app can be used, on both servers: reached, full, silent, or of another release.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type Database, type DatabaseOptions, openDatabase, poolOf } from "../../src/connect/connect.ts";
import type { History, Migration } from "../../src/plan/plan.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { lookAtDatabases } from "../../src/run/look.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { mortal } from "../support/mortal.ts";
import { proxyTo } from "../support/proxy.ts";
import { acme } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const history: History = { finished: [] };
const newer: History = {
  finished: [{ name: "20260101000000-step", migration: { hash: `sha256:${"1".repeat(64)}` } as Migration }],
};
const inTime = () => AbortSignal.timeout(5_000);

/** So many connections stand on the server in the end, with the one that asks. */
async function atMost(direct: DatabaseOptions, most: number): Promise<void> {
  const text = {
    postgres: `SELECT count(*) AS n FROM pg_stat_activity WHERE datname = '${direct.name}'`,
    mariadb: `SELECT count(*) AS n FROM information_schema.processlist WHERE db = '${direct.name}'`,
  }[direct.engine];
  const open = async () => Number((await askServer(direct, text))[0]?.["n"]);
  const end = performance.now() + 5_000;
  while ((await open()) > most && performance.now() < end) {
    await new Promise((go) => setTimeout(go, 50));
  }
  const left = await open();
  assert.ok(left <= most, `${left} connections`);
}

for (const engine of engines) {
  const desk = async (t: TestContext) => {
    let database: Database | undefined;
    t.after(() => database?.close(AbortSignal.timeout(1_000))); // Before its database is dropped.
    const direct = await emptyDatabase(t, engine);
    const proxy = await proxyTo(t, direct);
    const first = await openDatabase({ ...direct, max: 1 });
    await onServer(poolOf(first), engine, (query) => makeJournal(query, engine));
    await first.close();
    const line = await mortal(t, proxy.options);
    database = await openDatabase({ ...line.options, max: 1 });
    return { direct, proxy, database, goAway: line.kill };
  };

  test(`${engine}: (S) a database that is away, and one of another release, are told apart, also the one with the companies`, async (t) => {
    const { goAway, database } = await desk(t);
    const other = await desk(t);
    assert.equal(await lookAtDatabases({ database, history }, inTime()), undefined);
    assert.equal((await lookAtDatabases({ database, history: newer }, inTime()))?.code, "migration.not_applied");
    const both = { database: other.database, control: database, history };
    assert.equal(await lookAtDatabases(both, inTime()), undefined);
    goAway();
    for (const databases of [{ database, history }, both]) {
      await assert.rejects(lookAtDatabases(databases, inTime()), { code: "database.unavailable" });
    }
  });

  test(`${engine}: (S) an app that uses all its connections is no reason, and one that does not answer keeps none of a look`, async (t) => {
    const { proxy, database, direct } = await desk(t);
    const mayEnd = Promise.withResolvers<void>();
    const begun = Promise.withResolvers<void>();
    const busy = database.read(acme, async () => {
      begun.resolve();
      await mayEnd.promise;
    });
    await begun.promise;
    assert.equal(await lookAtDatabases({ database, history }, inTime()), undefined);
    mayEnd.resolve();
    await busy;
    proxy.plan({ at: /sys_|pg_class|information_schema/iu, does: "hold" });
    for (let look = 0; look < 3; look += 1) {
      await assert.rejects(lookAtDatabases({ database, history }, AbortSignal.timeout(150)));
    }
    proxy.plan(undefined);
    assert.equal(await lookAtDatabases({ database, history }, inTime()), undefined);
    await atMost(direct, 3); // That of the pool, that beside it, and the one that asks.
  });

  test(`${engine}: (S) if one database is away and the other says nothing, the look ends at once and leaves no question behind`, async (t) => {
    const [records, list] = [await desk(t), await desk(t)];
    const databases = { database: records.database, control: list.database, history };
    list.goAway();
    records.proxy.plan({ at: /sys_|pg_class|information_schema/iu, does: "hold" });
    // Whoever asked has the answer, and stops its timer.
    const nobodyEndsIt = new AbortController().signal;
    const begun = performance.now();
    for (let look = 0; look < 3; look += 1) {
      await assert.rejects(lookAtDatabases(databases, nobodyEndsIt), { code: "database.unavailable" });
    }
    assert.ok(performance.now() - begun < 4_000, "It waited for the one that says nothing.");
    await atMost(records.direct, 3);
  });

  test(`${engine}: (S) a server that is full is there, so it is never called away`, async (t) => {
    const user = `app_${randomBytes(4).toString("hex")}`;
    const { direct } = await desk(t);
    const secret = direct.password?.reveal() ?? "";
    const words = {
      postgres: {
        make: [`CREATE ROLE ${user} LOGIN PASSWORD '${secret}' CONNECTION LIMIT 1`],
        drop: [`DROP ROLE ${user}`],
      },
      mariadb: {
        make: [
          `CREATE USER ${user} IDENTIFIED BY '${secret}' WITH MAX_USER_CONNECTIONS 1`,
          `GRANT SELECT ON sys_process TO ${user}`,
        ],
        drop: [`DROP USER ${user}`],
      },
    }[engine];
    await askServer(direct, ...words.make);
    try {
      const own = await openDatabase({ ...direct, user, max: 1 });
      // The pool has the only connection of this account, so there is none beside it.
      const looked = assert.rejects(lookAtDatabases({ database: own, history }, inTime()), { code: "database.busy" });
      await looked.finally(() => own.close(AbortSignal.timeout(1_000)));
    } finally {
      await askServer(direct, ...words.drop);
    }
  });
}
