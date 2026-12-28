import assert from "node:assert/strict";
import { test } from "node:test";
import { openPool } from "../../src/connect/connect.ts";
import { emptyDatabase, engines, onceOf } from "../support/empty-database.ts";

const once = onceOf(test);

/** What a caller can leave on a connection, beside its number and what is seen of it. */
const traces = {
  postgres: {
    leave: [
      "SET application_name = 'acme'",
      "CREATE TEMPORARY TABLE left_over AS SELECT 7 AS n",
      "SELECT pg_advisory_lock(7)",
      "DECLARE left_open CURSOR WITH HOLD FOR SELECT 7",
      "LISTEN acme",
      "SET ROLE pg_monitor",
    ],
    see: `SELECT pg_backend_pid() AS number, current_setting('application_name') || ' ' || current_user AS setting,
      (SELECT count(*) FROM pg_cursors WHERE name = 'left_open') + (SELECT count(*) FROM pg_listening_channels()) +
      (SELECT count(*) FROM pg_class WHERE relname = 'left_over') + (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory')
      AS others`,
  },
  mariadb: {
    leave: [
      "SET SESSION sql_mode = 'ANSI'",
      "SET @acme = 7",
      "CREATE TEMPORARY TABLE left_over AS SELECT 7 AS n",
      "DO GET_LOCK('acme', 0)",
    ],
    see: `SELECT CONNECTION_ID() AS number, @@sql_mode AS setting, (@acme IS NOT NULL) + (IS_USED_LOCK('acme') IS NOT NULL) +
      (SELECT count(*) FROM information_schema.TABLES WHERE TABLE_NAME = 'left_over') AS others`,
  },
};

/** Of a migration, and of a running app, whose connections are not reset after each transaction. */
const pools = [
  ["", false],
  [", also where its settings stay", true],
] as const;
for (const [engine, [which, keepsSettings]] of engines.flatMap((one) => pools.map((pool) => [one, pool] as const))) {
  test(`${engine}: RFC 16 rule 50: a connection is clean when the next caller gets it${which}`, async (t) => {
    const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1, keepsSettings });
    const { leave, see } = traces[engine];
    const begin = engine === "postgres" ? "BEGIN" : "START TRANSACTION";
    try {
      await pool.use(({ query }) => query("CREATE TABLE ticket (id bigint)", []));
      const saved = async () => (await pool.use(({ query }) => query("SELECT id FROM ticket", []))).count;
      const seen = async () => {
        const [row] = await pool.use(async ({ query }) => (await query(see, [])).rows);
        return { number: Number(row?.number), setting: row?.setting, others: Number(row?.others) };
      };
      const before = await seen();
      assert.equal(before.others, 0);
      const work = async (texts: readonly string[], end: () => void) =>
        pool.use(async ({ query, finish }) => {
          // What comes behind a transaction that can leave nothing still counts.
          await query(begin, []);
          await finish("COMMIT", true);
          for (const text of texts) {
            await query(text, []);
          }
          end();
        });
      await work(leave, () => {});
      // The same connection, so it was cleaned and not closed.
      assert.deepEqual(await seen(), before);
      const thrown = new Error("no");
      await assert.rejects(
        work(leave, () => assert.fail(thrown)),
        (error) => error === thrown,
      );
      assert.deepEqual(await seen(), before);

      const ended = (texts: readonly string[]) =>
        pool.use(async ({ query, finish }) => {
          for (const text of [begin, ...texts, ...leave]) {
            await query(text, []);
          }
          return finish("COMMIT");
        });
      assert.equal(await ended([]), true);
      assert.deepEqual(await seen(), before);
      if (engine === "postgres") {
        // It has a statement that failed, so the server undoes it and says so.
        const undone = await pool.use(async ({ query, finish }) => {
          await query(begin, []);
          await query("SELECT 1 / 0", []).catch(() => {});
          return finish("COMMIT");
        });
        assert.equal(undone, false);
        // Refused only at its end. The server then leaves out the cleaning that stands behind it, so nobody else gets this connection.
        await pool.use(({ query }) => query("CREATE TABLE late (id bigint UNIQUE DEFERRABLE INITIALLY DEFERRED)", []));
        await assert.rejects(ended(["INSERT INTO late VALUES (1), (1)"]), { code: "database.unique" });
        const { number, ...next } = await seen();
        assert.deepEqual(next, { setting: before.setting, others: 0 });
        assert.notEqual(number, before.number);
        before.number = number;
      }

      await work([begin, "INSERT INTO ticket VALUES (1)", ...leave], () => {});
      const { number, setting, others } = await seen();
      assert.deepEqual({ setting, others }, { setting: before.setting, others: 0 });
      assert.equal(await saved(), 0, "the open transaction was undone");
      // On PostgreSQL such a connection is closed. MariaDB undoes the transaction.
      assert.equal(number === before.number, engine === "mariadb");

      // A forgotten statement ends before the next caller gets the connection.
      await pool.use(async ({ query }) => {
        void query("INSERT INTO ticket VALUES (2)", []);
      });
      assert.equal(await saved(), 1);
    } finally {
      await pool.close(AbortSignal.timeout(2000));
    }
  });
}
for (const engine of engines) {
  once(`${engine}: a connection on which a statement still runs is closed, and nobody else gets it`, async (t) => {
    const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
    const numberNow = async () => {
      const [row] = await pool.use(async ({ query }) => (await query("SELECT pg_backend_pid() AS number", [])).rows);
      return Number(row?.["number"]);
    };
    try {
      // It cannot be cleaned while a statement still runs, so after 5 seconds it is closed. Until then its
      // place is taken, and with one place whoever waits for 2 seconds hears that.
      const last = await numberNow();
      const began = performance.now();
      await pool.use(async ({ query }) => {
        // Otherwise the server goes on after the connection is gone, and nobody can drop the database.
        await query("SET client_connection_check_interval = '50ms'", []);
        void query("SELECT pg_sleep(9)", []).catch(() => {});
      });
      const busy = { name: "DatabaseError", code: "database.busy" };
      await assert.rejects(numberNow(), busy);
      await assert.rejects(numberNow(), busy);
      assert.notEqual(await numberNow(), last);
      const ms = performance.now() - began;
      assert.ok(ms > 4900 && ms < 7000, `${ms} ms`);
    } finally {
      await pool.close(AbortSignal.timeout(2000));
    }
  });
}
