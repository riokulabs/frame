// What a stopped test process left is removed at once, by the mark that it was given (RFC 33 rule 5).
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { openPool } from "../src/connect/connect.ts";
import { removeOldTestDatabases, removeTestDatabasesOf } from "../src/test-database.ts";
import { emptyDatabase, engines } from "./support/empty-database.ts";
import { before, namesOn, prepare, send } from "./support/left-behind.ts";

const mark = "0a1b2c3d";
const table = "CREATE TABLE sys_test (made_at timestamp NULL)";

for (const engine of engines) {
  test(`${engine}: (S) RFC 33 rule 5: only the databases with this mark are removed`, async (t) => {
    const { setup, marked, killed, strange } = await prepare(t, engine);
    for (const name of [await marked(mark), await marked(mark)]) {
      assert.match(name, /^check_0a1b2c3d[0-9a-f]{8}$/);
    }
    const others = [
      await marked("0a1b2c3e"),
      await killed(1), // Without a mark.
      await strange("check_0a1b2c3d00000001"), // It never got its table.
      await strange("checkX0a1b2c3d00000002", table),
      await strange("check_0a1b2c3d0000003", table),
      await strange("check_0a1b2c3d000000004", table),
      await strange("check_0a1b2c3d0000000g", table),
      await strange("my_check_0a1b2c3d00000005", table),
    ];
    await removeTestDatabasesOf(setup, mark);
    assert.deepEqual((await namesOn(setup)).toSorted(), others.toSorted());
  });

  test(`${engine}: (S) RFC 33 rule 5: the database of the setup stays, also with this mark`, async (t) => {
    const { setup, marked } = await prepare(t, engine);
    const own = await marked(mark);
    await removeTestDatabasesOf({ ...setup, name: own }, mark);
    assert.deepEqual(await namesOn(setup), [own]);
  });

  test(`${engine}: RFC 33 rule 5: it is removed while a transaction in it is still open`, async (t) => {
    const { setup, marked } = await prepare(t, engine);
    const name = await marked(mark);
    const pool = await openPool({ ...setup, name, max: 1 });
    await pool
      .use(async ({ query }) => {
        await query("BEGIN", []);
        await query("INSERT INTO sys_test SELECT * FROM sys_test", []);
        await removeTestDatabasesOf(setup, mark);
        assert.deepEqual(await namesOn(setup), []);
      })
      .finally(() => pool.close(AbortSignal.timeout(2000)));
  });

  test(`${engine}: RFC 33 rule 5: after a day, a database with a mark is also found without it`, async (t) => {
    const { setup, marked } = await prepare(t, engine);
    const name = await marked(mark);
    await send({ ...setup, name }, `UPDATE sys_test SET made_at = ${before(engine, 25 * 60)}`);
    await removeOldTestDatabases(setup);
    assert.deepEqual(await namesOn(setup), []);
  });

  test(`${engine}: (S) RFC 33 rule 5: a server that does not answer is an error, without the password`, async (t) => {
    const setup = await emptyDatabase(t, engine);
    await assert.rejects(removeTestDatabasesOf({ ...setup, port: 1 }, mark), (error: { code?: unknown }) => {
      assert.equal(error.code, "database.unavailable");
      return !inspect(error).includes(String(setup.password?.reveal()));
    });
  });
}
