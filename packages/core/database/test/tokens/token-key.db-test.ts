// RFC 39 rule 2: the one key for the seals of all tokens of an app.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Database, type DatabaseOptions, openDatabase } from "../../src/connect/connect.ts";
import { expand } from "../../src/run/run.ts";
import { tokenKeysOf } from "../../src/tokens/tokens.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, letLeaseEnd, namesOf, outcomeOf } from "../support/history.ts";
import { idOf } from "../support/tables.ts";
import { askServer, goesAwayAt } from "../support/tables-on-server.ts";

const history = (t: TestContext) => historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);

/** As a server of the app reads it when it starts. */
async function keyIn(options: DatabaseOptions): Promise<string | undefined> {
  const database = await openDatabase(options);
  try {
    const [key, ...others] = await tokenKeysOf(database, true);
    assert.deepEqual(others, []);
    assert.notEqual(key?.canSeal, false, "the only one seals at once");
    return key?.key;
  } finally {
    await database.close();
  }
}

/** 32 bytes as base64url, written in the one way that is right. */
function checkForm(key: string | undefined): void {
  assert.match(key ?? "", /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(key ?? "", "base64url").toString("base64url"), key);
}

for (const engine of engines) {
  test(`${engine}: RFC 39 rule 2: two runs at once and a later one leave one key, and another app has another`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const migrations = await history(t);
    const both = await Promise.all([1, 2].map(() => outcomeOf(expand({ database, history: migrations }))));
    const names = namesOf(migrations);
    for (const outcome of both) {
      assert.ok(
        [names, [], ["migration.running"]].some((one) => one.join() === outcome.join()),
        outcome.join(),
      );
    }
    const key = await keyIn(database);
    checkForm(key);
    assert.deepEqual(await outcomeOf(expand({ database, history: migrations })), []);
    assert.equal(await keyIn(database), key);
    assert.equal((await askServer(database, "SELECT id FROM sys_token_key")).length, 1);

    const other = await emptyDatabase(t, engine);
    const outcome = await expand({ database: other, history: migrations });
    const otherKey = await keyIn(other);
    checkForm(otherKey);
    assert.notEqual(otherKey, key);
    // (S) Neither the outcome nor the journal shows it.
    const journal = await askServer(other, "SELECT * FROM sys_migration");
    assert.ok(!JSON.stringify([outcome, journal]).includes(otherKey ?? ""));
  });

  test(`${engine}: RFC 39 rule 2: a run that ends before the key is written goes on, and until then there is none`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const migrations = await history(t);
    const away = await goesAwayAt(t, database, "INSERT INTO sys_token_key", false);
    await assert.rejects(expand({ database: away, history: migrations }), { code: "database.unavailable" });
    assert.deepEqual(await askServer(database, "SELECT id FROM sys_token_key"), [], "the table is there");
    assert.equal(await keyIn(database), undefined);
    await askServer(database, letLeaseEnd);
    assert.deepEqual(await outcomeOf(expand({ database, history: migrations })), namesOf(migrations));
    checkForm(await keyIn(database));
  });

  test(`${engine}: RFC 39 rule 2: a database that is older than this table gets it with its next run`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const migrations = await history(t);
    assert.equal(await keyIn(database), undefined);
    assert.ok((await expand({ database, history: migrations })).ok);
    await askServer(database, "DROP TABLE sys_token_key");
    assert.equal(await keyIn(database), undefined);
    assert.deepEqual(await outcomeOf(expand({ database, history: migrations })), []);
    checkForm(await keyIn(database));
  });

  test(`${engine}: (S) of several keys, the newest that every server has read seals, and one that has ended is not given`, async (t) => {
    let database: Database | undefined;
    // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
    t.after(() => database?.close());
    const options = await emptyDatabase(t, engine);
    assert.ok((await expand({ database: options, history: await history(t) })).ok);
    const open = await openDatabase(options);
    database = open;
    const { ago, key } = {
      postgres: { ago: (seconds: number) => `clock_timestamp() - interval '${seconds} seconds'`, key: '"key"' },
      mariadb: { ago: (seconds: number) => `UTC_TIMESTAMP(3) - INTERVAL ${seconds} SECOND`, key: "`key`" },
    }[engine];
    /** Each with how long ago it was made and ended, in seconds. Their value is their name. */
    const has = (...keys: readonly [number: number, made: number, ended?: number][]) =>
      askServer(
        options,
        "DELETE FROM sys_token_key",
        ...keys.map(
          ([number, made, ended]) => `INSERT INTO sys_token_key (id, ${key}, made_at, ends_at)
            VALUES ('${idOf(number)}', 'key ${number}', ${ago(made)}, ${ended === undefined ? "NULL" : ago(ended)})`,
        ),
      );
    const year = 365 * 86_400;
    for (const isFirst of [true, false]) {
      const found = async () =>
        (await tokenKeysOf(open, isFirst)).map((one) => `${one.key}${one.canSeal ? " seals" : ""}`);
      await has([1, 0]);
      assert.deepEqual(await found(), ["key 1 seals"], "the only one seals at once");
      await has([1, year, -100], [2, 50]);
      assert.deepEqual(await found(), ["key 2", "key 1 seals"], "not every server has read the second one");
      await has([1, 20, -100], [2, 5]);
      assert.deepEqual(await found(), ["key 2", "key 1 seals"], "the first one goes on, also in its first minute");
      await has([1, year, -100], [2, 70]);
      assert.deepEqual(await found(), ["key 2 seals", "key 1 seals"]);
      await has([1, year, -100], [2, 50, -100], [3, 10]);
      assert.deepEqual(await found(), ["key 3", "key 2", "key 1 seals"]);
      await has([1, year, 1], [2, 50]);
      assert.deepEqual(await found(), ["key 2"], "one that has ended still keeps the new one from sealing at once");
      await has([1, year, 1], [2, 100, 1]);
      assert.deepEqual(await found(), []);
    }
    await has([1, year, -100], [2, 50]);
    const inSession = await open.read(idOf(9), (session) => session.tokenKeys());
    assert.deepEqual(inSession, [
      { id: idOf(2), key: "key 2", canSeal: false },
      { id: idOf(1), key: "key 1", canSeal: true },
    ]);
  });
}
