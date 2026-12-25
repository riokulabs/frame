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

/** Asks the server to wait. No statement of the builder can do that. */
const slow = { postgres: "SELECT pg_sleep($1)", mariadb: "SELECT SLEEP(?) FROM ticket" };

for (const engine of engines) {
  test(`${engine}: RFC 27 rule 42: all statements of a question share one time, and the others keep theirs`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, 1));
    const seen: string[] = [];
    const isLimit = /statement_timeout'|max_statement_time/;
    /** Each select of the builder waits for 300 milliseconds first, within the same limit. */
    const use: Pool["use"] = (run) =>
      db.pool.use((connection) =>
        run({
          ...connection,
          async query(text, values) {
            seen.push(isLimit.test(text) ? "limit" : (text.split(" ")[0] ?? ""));
            return text.startsWith("select")
              ? connection.query(slow[engine], [0.3]).then(() => connection.query(text, values))
              : connection.query(text, values);
          },
        }),
      );
    const { read, transaction } = callsOf(engine, { ...db.pool, use });
    const began = performance.now();
    let answers = 0;
    const question = async (session: Session) => {
      const own = session.within(1000);
      for (;;) {
        await ids(own);
        answers += 1;
      }
    };
    await assert.rejects(read(acme, question), { name: "DatabaseError", code: "database.too_slow" });
    const ms = performance.now() - began;
    assert.equal(answers, 3);
    assert.ok(ms > 900 && ms < 1800, `${ms} ms`);
    // The server is done with it, and the same pool answers.
    assert.deepEqual(await db.read(acme, ids), [1]);

    // Beside a question that is over, and with less than it took.
    await transaction(acme, async (session) => {
      await ids(session.within(400));
      await ids(session);
      await ids(session);
      await add(session, 2);
    });
    assert.deepEqual(await db.read(acme, ids), [1, 2]);
    // A quick question costs no further statement.
    seen.length = 0;
    await callsOf(engine, {
      ...db.pool,
      use: (run) =>
        db.pool.use((connection) =>
          run({
            ...connection,
            query(text, values) {
              seen.push(isLimit.test(text) ? "limit" : (text.split(" ")[0] ?? ""));
              return connection.query(text, values);
            },
          }),
        ),
    }).read(acme, (session) => ids(session.within(5000)));
    assert.equal(seen.filter((what) => what === "limit").length, 1);
  });

  test(`${engine}: RFC 16 rule 48: a question that used up its time does not shorten the saving`, async (t) => {
    await using db = await desk(t, engine);
    const limit = {
      postgres: "SELECT setting::float AS ms FROM pg_settings WHERE name = 'statement_timeout'",
      mariadb: "SELECT @@max_statement_time * 1000 AS ms",
    }[engine];
    const seen: number[] = [];
    const use: Pool["use"] = (run) =>
      db.pool.use((connection) =>
        run({
          ...connection,
          async query(text, values) {
            if (text === "COMMIT" || text.startsWith("select")) {
              seen.push(Number((await connection.query(limit, [])).rows[0]?.ms));
            }
            return connection.query(text, values);
          },
        }),
      );
    const { transaction } = callsOf(engine, { ...db.pool, use });
    await transaction(acme, async (session) => {
      await ids(session.within(300));
      await ids(session);
      await ids(session.within(60_000));
      await ids(session.within(700));
    });
    assert.deepEqual(seen, [300, 5000, 5000, 700, 5000]);
  });
}
