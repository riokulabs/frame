import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";

/** Four tickets, 1 to 4, with the count 0. `left` and `right` have one connection each, and wait for a row for 0.1 s at most. */
async function desk(t: TestContext, engine: Engine) {
  const options = await emptyDatabase(t, engine);
  const pools: Pool[] = [];
  const side = async (settings: Record<Engine, readonly string[]>) => {
    const pool = await openPool({ ...options, max: 1 });
    pools.push(pool);
    // Within each call, because the pool cleans a connection between two of them.
    const use: Pool["use"] = (run) =>
      pool.use(async (connection) => {
        for (const text of settings[engine]) {
          await connection.query(text, []);
        }
        return run(connection);
      });
    return callsOf(engine, { ...pool, use });
  };
  const { transaction } = await side({ postgres: [], mariadb: [] });
  await pools[0]?.use(({ query }) =>
    query("CREATE TABLE ticket (workspace_id uuid, id bigint PRIMARY KEY, count bigint)", []),
  );
  await transaction(acme, async (session) => {
    for (const id of [1, 2, 3, 4]) {
      await add(session, id);
    }
  });
  return {
    /** Of these, the server ends one when they wait for each other. */
    patient: { postgres: ["SET deadlock_timeout = '20ms'"], mariadb: [] },
    /** 55P03 on PostgreSQL. 1205 on MariaDB, which then undoes only the statement. */
    hasty: { postgres: ["SET lock_timeout = '20ms'"], mariadb: ["SET innodb_lock_wait_timeout = 0"] },
    side,
    [Symbol.asyncDispose]: async () => {
      await Promise.all(pools.map((pool) => pool.close(AbortSignal.timeout(2000))));
    },
  };
}
/** One row for each statement, because MariaDB may read, and lock, more than a list of IDs names. */
const raise = (session: Session, id: number) =>
  session.run(
    session.build
      .updateTable("ticket")
      .set((eb) => ({ count: eb("count", "+", 1) }))
      .where("workspace_id", "=", acme)
      .where("id", "=", id),
  );
const add = (session: Session, id: number) =>
  session.run(session.build.insertInto("ticket").values({ workspace_id: acme, id, count: 0 }));
const tickets = (session: Session) =>
  session.rows(
    session.build.selectFrom("ticket").select(["id", "count"]).where("workspace_id", "=", acme).orderBy("id"),
    {
      id: "integer",
      count: "integer",
    },
  );

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 18: of two that wait for each other, both are saved, each once`, async (t) => {
    await using db = await desk(t, engine);
    const sides = [await db.side(db.patient), await db.side(db.patient)] as const;
    let calls = 0;
    const both = Promise.withResolvers<void>();
    let holding = 0;
    const raiseAll = (one: number, other: number, own: number) => async (session: Session) => {
      calls += 1;
      await raise(session, one);
      holding += 1;
      if (holding === 2) {
        both.resolve();
      }
      await both.promise;
      // The last one waits in line when the server ends this transaction. It must not be saved on its own.
      await Promise.all([raise(session, other), raise(session, own)]);
    };
    await Promise.all([sides[0].transaction(acme, raiseAll(1, 2, 3)), sides[1].transaction(acme, raiseAll(2, 1, 4))]);
    assert.ok(calls > 2, "they never waited for each other");
    assert.deepEqual(await sides[0].read(acme, tickets), [
      { id: 1, count: 2 },
      { id: 2, count: 2 },
      { id: 3, count: 1 },
      { id: 4, count: 1 },
    ]);
  });

  test(`${engine}: RFC 16 rules 16, 18 and 19: a row that stays locked is a conflict after 4 tries`, async (t) => {
    await using db = await desk(t, engine);
    const [holder, waiting] = [await db.side(db.patient), await db.side(db.hasty)];
    let calls = 0;
    await holder.transaction(acme, async (session) => {
      await raise(session, 1);
      const code = { postgres: "55P03", mariadb: 1205 }[engine];
      await assert.rejects(
        waiting.transaction(acme, async (other) => {
          calls += 1;
          await add(other, 5);
          // Caught, and repeated all the same.
          await raise(other, 1).catch(() => {});
        }),
        { name: "DatabaseError", code: "database.conflict", cause: { code } },
      );
    });
    assert.equal(calls, 4);
    // Nothing is left of the four, though MariaDB keeps the first statement of each.
    assert.deepEqual(await waiting.read(acme, tickets), [
      { id: 1, count: 1 },
      { id: 2, count: 0 },
      { id: 3, count: 0 },
      { id: 4, count: 0 },
    ]);
  });

  test(`${engine}: RFC 16 rule 18: what came before the conflict is there once`, async (t) => {
    await using db = await desk(t, engine);
    const [holder, waiting] = [await db.side(db.patient), await db.side(db.hasty)];
    const [free, held] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const holding = holder.transaction(acme, async (session) => {
      await raise(session, 1);
      held.resolve();
      await free.promise;
    });
    await held.promise;
    let calls = 0;
    await waiting.transaction(acme, async (session) => {
      calls += 1;
      if (calls === 2) {
        free.resolve();
        await holding;
      }
      await add(session, 5);
      await raise(session, 1);
    });
    assert.equal(calls, 2);
    assert.deepEqual(await waiting.read(acme, tickets), [
      { id: 1, count: 2 },
      { id: 2, count: 0 },
      { id: 3, count: 0 },
      { id: 4, count: 0 },
      { id: 5, count: 0 },
    ]);
  });

  test(`${engine}: RFC 16 rules 16 and 17: a statement that failed undoes all, also when it was caught`, async (t) => {
    await using db = await desk(t, engine);
    const { read, transaction } = await db.side(db.patient);
    const failed = {
      name: "DatabaseError",
      code: "database.failed",
      cause: { code: engine === "postgres" ? "23505" : 1062 },
    };
    await assert.rejects(
      transaction(acme, async (session) => {
        await add(session, 5);
        await assert.rejects(add(session, 1), failed);
        // It would work on MariaDB.
        await assert.rejects(add(session, 6), failed);
        return "fine";
      }),
      failed,
    );
    assert.equal((await read(acme, tickets)).length, 4);
  });
}
