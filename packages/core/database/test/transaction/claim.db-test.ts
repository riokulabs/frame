import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf, tryAgain } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const birch = "019b0000-0000-7000-8000-00000000000b";
const tables = {
  postgres: [
    `CREATE TABLE request (workspace_id uuid, "key" varchar(50) COLLATE "C", PRIMARY KEY (workspace_id, "key"))`,
  ],
  mariadb: [
    `CREATE TABLE request (workspace_id uuid, \`key\` varchar(50), PRIMARY KEY (workspace_id, \`key\`))
      ENGINE=InnoDB CHARSET utf8mb4 COLLATE utf8mb4_nopad_bin`,
  ],
};

/** Two callers with a connection of their own each. `arrived` has every statement of the second one. */
async function desk(t: TestContext, engine: Engine) {
  const options = await emptyDatabase(t, engine);
  const pools = [await openPool({ ...options, max: 1 }), await openPool({ ...options, max: 1 })] as const;
  await pools[0].use(async ({ query }) => {
    for (const table of tables[engine]) {
      await query(table, []);
    }
  });
  const arrived: string[] = [];
  const use: Pool["use"] = (run) =>
    pools[1].use((connection) =>
      run({
        ...connection,
        query(text, values) {
          arrived.push(text);
          return connection.query(text, values);
        },
      }),
    );
  return {
    ...{ arrived, one: callsOf(engine, pools[0]), two: callsOf(engine, { ...pools[1], use }) },
    [Symbol.asyncDispose]: async () => {
      await Promise.all(pools.map((pool) => pool.close(AbortSignal.timeout(2000))));
    },
  };
}
const claim = (session: Session, key: string) => session.claim("request", { workspace_id: session.workspaceId, key });
const keys = async ({ build, rows, workspaceId }: Session) => {
  const all = build.selectFrom("request").select("key").where("workspace_id", "=", workspaceId).orderBy("key");
  return (await rows(all, { key: "text" })).map(({ key }) => key);
};

/** The first one claims the key and ends as `ends` says, 300 milliseconds after the second one began to wait. */
async function race(db: Awaited<ReturnType<typeof desk>>, ends: "saves" | "undoes" | "stays") {
  const has = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  const thrown = new Error("undone");
  const first = db.one.transaction(acme, async (session) => {
    assert.equal(await claim(session, "k"), "new");
    has.resolve();
    await goOn.promise;
    if (ends === "undoes") {
      throw thrown;
    }
  });
  // Heard from the start: it ends while nobody waits for it.
  const ended = first.catch((error) => assert.equal(error, thrown));
  await has.promise;
  let calls = 0;
  const began = performance.now();
  const second = db.two.transaction(acme, async (session) => {
    calls += 1;
    return claim(session, "k");
  });
  if (ends !== "stays") {
    setTimeout(goOn.resolve, 300);
  }
  const said = await second;
  const ms = performance.now() - began;
  goOn.resolve();
  await ended;
  return { said, calls, ms };
}

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 70: whoever saves the same key at the same time`, async (t) => {
    await t.test("was undone: the key is new", async (s) => {
      await using db = await desk(s, engine);
      const { said, calls, ms } = await race(db, "undoes");
      assert.deepEqual([said, calls], ["new", 1]);
      assert.ok(ms > 250 && ms < 2000, `${ms} ms`);
      assert.deepEqual(await db.one.read(acme, keys), ["k"]);
    });
    await t.test("saved it while the second one waited: it is there", async (s) => {
      await using db = await desk(s, engine);
      const { said, calls } = await race(db, "saves");
      assert.deepEqual([said, calls], ["there", 1]);
      assert.deepEqual(await db.one.read(acme, keys), ["k"]);
    });
    await t.test("goes on for more than 2 seconds: busy, and the function does not run again", async (s) => {
      await using db = await desk(s, engine);
      const { said, calls, ms } = await race(db, "stays");
      assert.deepEqual([said, calls], ["busy", 1]);
      assert.ok(ms > 1500 && ms < 4000, `${ms} ms`);
    });
  });

  test(`${engine}: RFC 16 rule 70: a key that was saved before is there, and other keys and workspaces do not wait`, async (t) => {
    await using db = await desk(t, engine);
    await db.one.transaction(acme, async (session) => {
      for (const key of ["Key", "key", "key "]) {
        assert.equal(await claim(session, key), "new", `"${key}"`);
      }
      // The first one is still open.
      assert.equal(await db.two.transaction(acme, (other) => claim(other, "kex")), "new");
      assert.equal(await db.two.transaction(acme, (other) => claim(other, "kez")), "new");
      assert.equal(await db.two.transaction(birch, (other) => claim(other, "key")), "new");
    });
    assert.equal(await db.two.transaction(acme, (session) => claim(session, "key ")), "there");
    assert.deepEqual(await db.one.read(acme, keys), ["Key", "kex", "key", "key ", "kez"]);
  });

  test(`${engine}: RFC 16 rule 70: after "there", the transaction can only end, and saves nothing`, async (t) => {
    await using db = await desk(t, engine);
    await db.one.transaction(acme, (session) => claim(session, "k"));
    const said = await db.two.transaction(acme, async (session) => {
      assert.equal(await claim(session, "before"), "new");
      const answer = await claim(session, "k");
      const sent = db.arrived.length;
      for (const next of [() => claim(session, "after"), () => keys(session), () => session.now()]) {
        await assert.rejects(next, TypeError);
      }
      assert.equal(db.arrived.length, sent);
      return answer;
    });
    assert.equal(said, "there");
    assert.deepEqual(await db.one.read(acme, keys), ["k"]);
    // It may also begin again, or throw what it likes.
    let calls = 0;
    await db.two.transaction(acme, async (session) => {
      calls += 1;
      if ((await claim(session, calls === 1 ? "k" : "other")) === "there") {
        throw tryAgain();
      }
    });
    assert.equal(calls, 2);
    assert.deepEqual(await db.one.read(acme, keys), ["k", "other"]);
  });

  test(`${engine}: RFC 16 rule 70: a row of another workspace does not reach the server`, async (t) => {
    await using db = await desk(t, engine);
    await db.two.transaction(acme, async (session) => {
      const sent = db.arrived.length;
      for (const row of [{ workspace_id: birch, key: "k" }, { key: "k" }]) {
        await assert.rejects(async () => session.claim("request", row), TypeError);
      }
      assert.equal(db.arrived.length, sent);
      // It was no failed statement, so the transaction goes on.
      assert.equal(await claim(session, "k"), "new");
    });
    assert.deepEqual(await db.one.read(acme, keys), ["k"]);
    assert.deepEqual(await db.one.read(birch, keys), []);
  });

  test(`${engine}: RFC 16 rules 28 and 70: after "new", every other statement waits as long as before`, async (t) => {
    const limit = { postgres: "SHOW lock_timeout", mariadb: "SELECT @@innodb_lock_wait_timeout AS lock_timeout" };
    let seen: unknown;
    const options = await emptyDatabase(t, engine);
    const pool = await openPool({ ...options, max: 1 });
    try {
      await pool.use(async ({ query }) => query(tables[engine][0] ?? "", []));
      const use: Pool["use"] = (run) =>
        pool.use((connection) =>
          run({
            ...connection,
            async query(text, values) {
              if (text === "COMMIT") {
                seen = (await connection.query(limit[engine], [])).rows[0]?.["lock_timeout"];
              }
              return connection.query(text, values);
            },
          }),
        );
      await callsOf(engine, { ...pool, use }).transaction(acme, (session) => claim(session, "k"));
      assert.equal(String(seen), { postgres: "3s", mariadb: "3" }[engine]);
    } finally {
      await pool.close(AbortSignal.timeout(2000));
    }
  });
}
