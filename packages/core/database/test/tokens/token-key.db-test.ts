// RFC 39 rule 2: the one key for the seals of all tokens of an app.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type DatabaseOptions, openDatabase } from "../../src/connect/connect.ts";
import { expand } from "../../src/run/run.ts";
import { tokenKeyOf } from "../../src/tokens/tokens.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, letLeaseEnd, namesOf, outcomeOf } from "../support/history.ts";
import { askServer, goesAwayAt } from "../support/tables-on-server.ts";

const history = (t: TestContext) => historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);

/** As a server of the app reads it when it starts. */
async function keyIn(options: DatabaseOptions): Promise<string | undefined> {
  const database = await openDatabase(options);
  try {
    return await tokenKeyOf(database);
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
    assert.deepEqual(await askServer(database, "SELECT one FROM sys_token_key"), [{ one: 1 }]);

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
    assert.deepEqual(await askServer(database, "SELECT one FROM sys_token_key"), [], "the table is there");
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
}
