import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type Connection, type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf, DatabaseError } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";

/** `db` goes through the proxy. `saved` asks the server itself. */
async function desk(t: TestContext, engine: Engine) {
  const real = await emptyDatabase(t, engine);
  const proxy = await proxyTo(t, real);
  const straight = await openPool({ ...real, max: 1 });
  const pool = await openPool({ ...proxy.options, max: 1 });
  await straight.use(({ query }) => query("CREATE TABLE ticket (workspace_id uuid, id bigint PRIMARY KEY)", []));
  return {
    ...{ real, straight, pool, proxy, ...callsOf(engine, pool) },
    saved: () => callsOf(engine, straight).read(acme, ids),
    [Symbol.asyncDispose]: async () => {
      await Promise.all([straight, pool].map((each) => each.close(AbortSignal.timeout(2000))));
    },
  };
}
const add = ({ build, run }: Session, id: number) => run(build.insertInto("ticket").values({ workspace_id: acme, id }));
const ids = async ({ build, rows }: Session) => {
  const all = build.selectFrom("ticket").select("id").where("workspace_id", "=", acme).orderBy("id");
  return (await rows(all, { id: "integer" })).map(({ id }) => id);
};
const unavailable = { name: "DatabaseError", code: "database.unavailable" };

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 20 and 21: a connection that breaks before saving, and while saving`, async (t) => {
    const cases = [
      { at: /insert into/, code: "database.unavailable", left: [] },
      // The server had saved it. Doing it again would do it twice.
      { at: /COMMIT(?!T)/, code: "database.outcome_unknown", left: [1] },
    ];
    for (const { at, code, left } of cases) {
      await using db = await desk(t, engine);
      db.proxy.plan({ at, does: "cut" });
      let calls = 0;
      const run = (session: Session) => {
        calls += 1;
        return add(session, 1);
      };
      await assert.rejects(db.transaction(acme, run), { name: "DatabaseError", code }, String(at));
      assert.equal(calls, 1, String(at));
      assert.deepEqual(await db.saved(), left, String(at));
    }
  });

  test(`${engine}: RFC 16 rule 20: one that broke while the function did something else saved nothing`, async (t) => {
    await using db = await desk(t, engine);
    let used: Connection | undefined;
    const use: Pool["use"] = (run) =>
      db.pool.use((connection) => {
        used = connection;
        return run(connection);
      });
    const work = async (session: Session) => {
      await add(session, 1);
      db.proxy.cut();
      while (used?.works()) {
        await pause(5);
      }
    };
    await assert.rejects(callsOf(engine, { ...db.pool, use }).transaction(acme, work), unavailable);
    assert.deepEqual(await db.saved(), []);
  });

  test(`${engine}: RFC 16 rule 20: a read has nothing to save, so its outcome is known`, async (t) => {
    await using db = await desk(t, engine);
    db.proxy.plan({ at: /COMMIT(?!T)/, does: "cut" });
    await assert.rejects(db.read(acme, ids), unavailable);
  });

  test(`${engine}: a connection that breaks while nobody uses it does not end the process`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, 1));
    db.proxy.cut();
    await pause(50);
    // The first one may still get the broken connection.
    const asked = () => db.read(acme, ids);
    assert.deepEqual(await asked().catch(asked), [1]);
  });

  test(`${engine}: RFC 16 rules 20 and 49: the server ends the connection during a transaction`, async (t) => {
    await using db = await desk(t, engine);
    const own = { postgres: "SELECT pg_backend_pid() AS id", mariadb: "SELECT CONNECTION_ID() AS id" }[engine];
    const end = {
      postgres: (id: number) => `SELECT pg_terminate_backend(${id})`,
      mariadb: (id: number) => `KILL ${id}`,
    };
    let id = 0;
    const use: Pool["use"] = (run) =>
      db.pool.use(async (connection) => {
        id = Number((await connection.query(own, [])).rows[0]?.["id"]);
        return run(connection);
      });
    const work = async (session: Session) => {
      await add(session, 1);
      await db.straight.use(({ query }) => query(end[engine](id), []));
      await add(session, 2);
    };
    await assert.rejects(callsOf(engine, { ...db.pool, use }).transaction(acme, work), unavailable);
    assert.deepEqual(await db.saved(), []);
  });
}

test("RFC 16 rules 15 and 20: a server that allows only reading, and a read that tries to write", async () => {
  // What PostgreSQL says as a standby, and MariaDB with `read_only`.
  for (const [engine, code] of [
    ["postgres", "25006"],
    ["mariadb", 1290],
  ] as const) {
    const connection = {
      async query(text: string) {
        if (/^BEGIN|^START/.test(text)) {
          throw new DatabaseError("database.failed", "The database refused a statement.", { code });
        }
        return { rows: [], columns: [], count: 0 };
      },
      ...{ works: () => true, breakOff: () => {}, clean: async () => {}, end: async () => {} },
    };
    const calls = callsOf(engine, { use: (run) => run(connection), close: async () => {} });
    const heard = (expected: string) => (error: DatabaseError) => error.code === expected && error.cause?.code === code;
    await assert.rejects(
      calls.transaction(acme, async () => {}),
      heard("database.unavailable"),
    );
    await assert.rejects(
      calls.read(acme, async () => {}),
      heard("database.failed"),
    );
  }
});
