import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { inspect } from "node:util";
import { openDatabase, openPool } from "../../src/connect/connect.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const times = {
  postgres: "SELECT DATE '2026-03-29' AS day, TIME '01:30' AS hour, TIMESTAMP '2026-03-29 01:30' AS moment",
  mariadb: "SELECT DATE '2026-03-29' AS day, TIME '01:30' AS hour, CAST('2026-03-29 01:30' AS DATETIME(3)) AS moment",
};
const unavailable = { name: "DatabaseError", code: "database.unavailable" };

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 43: an error shows no address, account, database or password`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const hidden = { user: "somebody_else", password: "Wrong-Word-4711", name: options.name, host: "localhost" };
    const error = await openDatabase({ ...options, ...hidden, password: { reveal: () => hidden.password } }).then(
      () => assert.fail("it opened"),
      (thrown: unknown) => thrown,
    );
    assert.ok(error instanceof Error);
    assert.deepEqual({ name: error.name, code: "code" in error && error.code }, unavailable);
    const printed = `${error}\n${error.stack}\n${JSON.stringify(error)}\n${inspect(error, { depth: Infinity, showHidden: true })}`;
    for (const [what, text] of Object.entries(hidden)) {
      assert.ok(!printed.includes(text), `the ${what} is in:\n${printed}`);
    }
  });

  test(`${engine}: RFC 16 rule 42: a time comes back as it is stored, in every time zone of the computer`, async (t) => {
    const { TZ } = process.env;
    t.after(() => {
      if (TZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = TZ;
      }
    });
    const pool = await openPool(await emptyDatabase(t, engine));
    // 01:30 on this day does not exist in London.
    for (const zone of ["Europe/London", "America/Los_Angeles"]) {
      process.env.TZ = zone;
      const { rows } = await pool.use((connection) => connection.query(times[engine], []));
      const moment = { postgres: "2026-03-29 01:30:00", mariadb: "2026-03-29 01:30:00.000" }[engine];
      assert.deepEqual({ ...rows[0] }, { day: "2026-03-29", hour: "01:30:00", moment }, zone);
    }
    await pool.close();
  });

  test(`${engine}: RFC 16 rules 7 and 8: closing waits for the calls that run, and takes no new one`, async (t) => {
    const pool = await openPool(await emptyDatabase(t, engine));
    const order: string[] = [];
    const running = pool.use(async (connection) => {
      await pause(200);
      await connection.query("SELECT 1", []);
      order.push("call");
    });
    await pause(50);
    const closing = pool.close().then(() => order.push("closed"));
    await assert.rejects(
      pool.use(async () => order.push("new call")),
      unavailable,
    );
    await Promise.all([running, closing]);
    assert.deepEqual(order, ["call", "closed"]);
    await assert.rejects(
      pool.use(async () => order.push("later call")),
      unavailable,
    );
    assert.equal(order.length, 2);
  });
}

// MariaDB has the encoding at each table and connection, so there is nothing to refuse.
if (engines.includes("postgres")) {
}

if (engines.includes("mariadb")) {
}
