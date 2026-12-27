import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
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
}

const idle = {
  usual: { postgres: "'idle_in_transaction_session_timeout', '10000'", mariadb: "idle_transaction_timeout = 10" },
  short: { postgres: "'idle_in_transaction_session_timeout', '1000'", mariadb: "idle_transaction_timeout = 1" },
};

for (const engine of engines) {
  test(`${engine}: a transaction that sends nothing any more loses its locks, and one without a word for 4 seconds does not`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, 1));
    const seen: string[] = [];
    /** The limit is 10 seconds. Here it is one, so that nobody waits for that long. */
    const use: Pool["use"] = (run) =>
      db.pool.use((connection) =>
        run({
          ...connection,
          query(text, values) {
            seen.push(text);
            return connection.query(text.replace(idle.usual[engine], idle.short[engine]), values);
          },
        }),
      );
    const held = Promise.withResolvers<void>();
    const over = Promise.withResolvers<void>();
    // Like a process that stands still, for example because its computer sleeps.
    const still = callsOf(engine, { ...db.pool, use }).transaction(acme, async (session) => {
      await touch(session, 1);
      held.resolve();
      await over.promise;
      await add(session, 2);
    });
    const lost = assert.rejects(still, { name: "DatabaseError", code: "database.unavailable" });
    await held.promise;
    await db.transaction(acme, (session) => touch(session, 1));
    over.resolve();
    await lost;
    assert.ok(seen.some((text) => text.includes(idle.usual[engine])));

    await db.transaction(acme, async (session) => {
      await touch(session, 1);
      await pause(4000); // A service outside may take that long.
      await add(session, 3);
    });
    assert.deepEqual(await db.read(acme, ids), [1, 3]);
  });
}

for (const engine of engines) {
}
