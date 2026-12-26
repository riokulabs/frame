import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type Connection, type DatabaseOptions, openPool, type Pool } from "../src/connect/connect.ts";
import { makeTestDatabase } from "../src/test-database.ts";
import { emptyDatabase, engines } from "./support/empty-database.ts";

/** Runs `texts` one after another, and `then` on the same connection. */
const work = (pool: Pool, texts: readonly string[], then: (connection: Connection) => Promise<void> = async () => {}) =>
  pool.use(async (connection) => {
    for (const text of texts) {
      await connection.query(text, []);
    }
    await then(connection);
  });

const begin = "START TRANSACTION";
const read = "SELECT made_at FROM sys_test";
const save = "INSERT INTO sys_test VALUES ('2026-12-23 10:00:00')";

/** So many changes that MariaDB cleans up for a while after the transaction, and holds the table meanwhile. */
const muchWork = [
  "CREATE TABLE note (place bigint, words varchar(100))",
  "CREATE INDEX by_words ON note (words)",
  "INSERT INTO note VALUES (0, 'first')",
  ...Array.from({ length: 12 }, (_, turn) => `INSERT INTO note SELECT place + ${2 ** turn}, words FROM note`),
  begin,
  "UPDATE note SET words = 'second'",
  "DELETE FROM note WHERE place < 2000",
];

async function exists(options: DatabaseOptions, name: string): Promise<boolean> {
  const pool = await openPool(options);
  const from = { postgres: "pg_database WHERE datname", mariadb: "information_schema.schemata WHERE schema_name" };
  const { count } = await pool
    .use(({ query }) => query(`SELECT 1 AS one FROM ${from[options.engine]} = '${name}'`, []))
    .finally(() => pool.close());
  return count > 0;
}

/** Until the server runs a question that sleeps in this database. It looks often, because the question is soon over. */
async function untilAsleep(from: Pool, engine: DatabaseOptions["engine"], name: string): Promise<void> {
  const sleeping = {
    postgres: `SELECT 1 AS one FROM pg_stat_activity WHERE datname = '${name}' AND wait_event = 'PgSleep'`,
    mariadb: `SELECT 1 AS one FROM information_schema.PROCESSLIST WHERE DB = '${name}' AND STATE = 'User sleep'`,
  };
  const end = performance.now() + 10_000;
  while ((await from.use(({ query }) => query(sleeping[engine], []))).count === 0) {
    assert.ok(performance.now() < end, "The server never ran the question.");
    await pause(5);
  }
}

for (const engine of engines) {
  test(`${engine}: a transaction left open is named, and the others on the server go on`, async (t) => {
    const setup = await emptyDatabase(t, engine);
    const other = await makeTestDatabase(setup);
    const [beside, outside] = [await openPool({ ...setup, name: other.name }), await openPool(setup)];
    const removed = Promise.withResolvers<void>();
    const commit = async ({ query }: Connection) => {
      await removed.promise;
      await query("COMMIT", []);
    };
    await work(outside, ["CREATE TABLE sys_test (made_at timestamp NULL)"]);
    const others = Promise.all([beside, outside].map((pool) => work(pool, [begin, save, read], commit)));
    try {
      for (const texts of [
        [begin, save],
        [begin, read],
      ]) {
        const { name, remove } = await makeTestDatabase(setup);
        const forgotten = await openPool({ ...setup, name });
        await work(forgotten, texts, async () => {
          const began = performance.now();
          const twice = [remove(), remove()];
          await assert.rejects(Promise.all(twice), {
            name: "Error",
            message: "This test left a transaction open. Wait for it, or end it, before the test ends.",
          });
          // Only the first one has something to say.
          await twice[1];
          await remove();
          assert.ok(performance.now() - began < 5000);
        });
        assert.equal(await exists(setup, name), false);
        await forgotten.close(AbortSignal.timeout(2000));
      }
    } finally {
      removed.resolve();
      await others;
      await Promise.all([beside.close(), outside.close()]);
      await other.remove();
    }
  });

  test(`${engine}: a transaction that has ended is not named`, async (t) => {
    const setup = await emptyDatabase(t, engine);
    const once = async (_: unknown, index: number) => {
      const { name, remove } = await makeTestDatabase(setup);
      const pool = await openPool({ ...setup, name });
      const texts = index % 4 < 2 ? muchWork : [begin, save];
      await work(pool, [...texts, index % 2 === 0 ? "COMMIT" : "ROLLBACK"], remove);
      await pool.close(AbortSignal.timeout(2000));
    };
    for (let round = 0; round < 5; round += 1) {
      await Promise.all(Array.from({ length: 10 }, once));
    }
  });

  test(`${engine}: a question that another process asks meanwhile is no transaction left open`, async (t) => {
    const setup = await emptyDatabase(t, engine);
    const { name, remove } = await makeTestDatabase(setup);
    const [other, outside] = [await openPool({ ...setup, name }), await openPool(setup)];
    const wait = { postgres: "pg_sleep(0.5)", mariadb: "sleep(0.5)" };
    await work(other, ["SELECT 1"]); // So it is connected, and asks at once.
    const asked = other.use(({ query }) => query(`SELECT made_at, ${wait[engine]} AS waited FROM sys_test`, []));
    // Otherwise the database can be gone before the question arrives.
    const removed = untilAsleep(outside, engine, name).then(remove);
    const [{ count }] = await Promise.all([asked, removed]);
    assert.equal(count, 1);
    assert.equal(await exists(setup, name), false);
    await Promise.all([other.close(AbortSignal.timeout(2000)), outside.close()]);
  });

  test(`${engine}: an account that may not end the connections of others gets an error in time`, async (t) => {
    const setup = await emptyDatabase(t, engine);
    const admin = await openPool(setup);
    const [user, password] = [`check_${randomBytes(4).toString("hex")}`, randomBytes(12).toString("hex")];
    const make = {
      postgres: [`CREATE ROLE ${user} LOGIN CREATEDB PASSWORD '${password}'`],
      mariadb: [
        `CREATE USER ${user} IDENTIFIED BY '${password}'`,
        `GRANT ALL ON \`check\\_%\`.* TO ${user}`,
        `GRANT ALL ON ${setup.name}.* TO ${user}`,
      ],
    };
    await work(admin, make[engine]);
    try {
      const { name, remove } = await makeTestDatabase({ ...setup, user, password: { reveal: () => password } });
      const forgotten = await openPool({ ...setup, name });
      await work(forgotten, [begin, read], async () => {
        const began = performance.now();
        const error = await remove().then(
          () => assert.fail("It was removed."),
          (reason) => reason,
        );
        assert.deepEqual([error.name, error.code], ["DatabaseError", "database.failed"]);
        assert.equal(String(error.stack).includes(password), false);
        assert.ok(performance.now() - began < 5000);
      });
      await forgotten.close();
      await remove();
    } finally {
      await work(admin, [engine === "postgres" ? `DROP ROLE ${user}` : `DROP USER ${user}`]);
      await admin.close();
    }
  });
}
