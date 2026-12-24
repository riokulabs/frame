import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";

async function desk(t: TestContext, engine: Engine) {
  const options = await emptyDatabase(t, engine);
  const pools: Pool[] = [];
  /** The calls of a database of its own, all on the same server. */
  const open = async () => {
    const pool = await openPool({ ...options, max: 2 });
    pools.push(pool);
    return { pool, ...callsOf(engine, pool) };
  };
  const first = await open();
  await first.pool.use(({ query }) => query("CREATE TABLE ticket (workspace_id uuid, id bigint PRIMARY KEY)", []));
  return {
    ...{ ...first, open },
    [Symbol.asyncDispose]: async () => {
      await Promise.all(pools.map((pool) => pool.close(AbortSignal.timeout(2000))));
    },
  };
}
const add = ({ build, run }: Session, id: number) => run(build.insertInto("ticket").values({ workspace_id: acme, id }));
const ids = async ({ build, rows }: Session) => {
  const all = build.selectFrom("ticket").select("id").where("workspace_id", "=", acme).orderBy("id");
  return (await rows(all, { id: "integer" })).map(({ id }) => id);
};
/** Waits as long as another one holds the row. */
const touch = ({ build, run }: Session, id: number) =>
  run(build.updateTable("ticket").set({ id }).where("workspace_id", "=", acme).where("id", "=", id));

/** Runs `work` while another transaction holds ticket 1. */
async function whileHeld(db: Awaited<ReturnType<typeof desk>>, work: (free: () => Promise<void>) => Promise<void>) {
  const holder = await db.open();
  const [held, free] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const holding = holder.transaction(acme, async (session) => {
    await touch(session, 1);
    held.resolve();
    await free.promise;
  });
  await held.promise;
  const letGo = async () => {
    free.resolve();
    await holding;
  };
  await work(letGo).finally(letGo);
}

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 27 and 28: a statement over its own limit is not repeated, and nothing is saved`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, 1));
    await whileHeld(db, async () => {
      let calls = 0;
      const run = async (session: Session) => {
        calls += 1;
        await add(session, 2);
        await touch(session, 1);
      };
      const code = { postgres: "57014", mariadb: 1969 }[engine];
      await assert.rejects(db.transaction(acme, run, { statementMs: 200 }), (error: Error & { code?: string }) => {
        assert.deepEqual([error.name, error.code], ["DatabaseError", "database.too_slow"]);
        assert.equal((error.cause as { code: unknown }).code, code);
        return true;
      });
      assert.equal(calls, 1);
    });
    assert.deepEqual(await db.read(acme, ids), [1]);
  });

  // This one takes 3 seconds: that is what it is about.
  test(`${engine}: RFC 16 rule 28: the wait for a locked row ends after 3 seconds, and the call begins again`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, 1));
    await whileHeld(db, async (free) => {
      const begins: number[] = [];
      await db.transaction(acme, async (session) => {
        begins.push(performance.now());
        if (begins.length === 2) {
          await free();
        }
        await add(session, 2);
        await touch(session, 1);
      });
      const [first = 0, second = 0] = begins;
      assert.equal(begins.length, 2);
      assert.ok(second - first > 2900 && second - first < 4900, `${second - first} ms`);
    });
    assert.deepEqual(await db.read(acme, ids), [1, 2]);
  });

  test(`${engine}: RFC 16 rule 27: each call has 5 seconds, or its own limit, and none of the one before`, async (t) => {
    await using db = await desk(t, engine);
    const limit = {
      postgres: "SELECT setting::float AS ms FROM pg_settings WHERE name = 'statement_timeout'",
      mariadb: "SELECT @@max_statement_time * 1000 AS ms",
    }[engine];
    const seen: number[] = [];
    // Asked in the same transaction, just before it ends.
    const use: Pool["use"] = (run) =>
      db.pool.use((connection) =>
        run({
          ...connection,
          async query(text, values) {
            if (text === "COMMIT") {
              seen.push(Number((await connection.query(limit, [])).rows[0]?.ms));
            }
            return connection.query(text, values);
          },
        }),
      );
    const { read, transaction } = callsOf(engine, { ...db.pool, use });
    for (const call of [read, transaction]) {
      await call(acme, ids);
      await call(acme, ids, { statementMs: 1500 });
      await call(acme, ids, { statementMs: 60_000 });
      await call(acme, ids, {});
    }
    assert.deepEqual(seen, [5000, 1500, 60_000, 5000, 5000, 1500, 60_000, 5000]);
  });

  test(`${engine}: RFC 16 rule 27: what is no number of milliseconds is refused, also what means no limit`, async (t) => {
    await using db = await desk(t, engine);
    const wrong = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31, "5000", null];
    for (const statementMs of wrong) {
      const run = async () => assert.fail("it ran");
      await assert.rejects(
        db.transaction(acme, run, { statementMs: statementMs as number }),
        { name: "TypeError", message: /^statementMs has to be/ },
        String(statementMs),
      );
    }
    await db.read(acme, ids, { statementMs: 2 ** 31 - 1 });
  });
}
