import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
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
const unknown = { name: "DatabaseError", code: "database.outcome_unknown" };

/** How many milliseconds `work` takes to fail with `error`. */
async function failsAfter(work: () => Promise<unknown>, error: object): Promise<number> {
  const began = performance.now();
  await assert.rejects(work, error);
  return performance.now() - began;
}
const isAbout = (ms: number, expected: number) =>
  // A busy computer may be late, but never early.
  assert.ok(ms > expected - 50 && ms < expected + 2000, `${ms} ms and not about ${expected}`);

// These wait for real limits, so they run side by side: the longest one takes 6 seconds.
for (const engine of engines) {
  const start = { postgres: /BEGIN/, mariadb: /START TRANSACTION/ }[engine];
  const options = { concurrency: true };
  test(`${engine}: a server that takes a statement and never answers`, options, async (t) => {
    await Promise.all([
      t.test("RFC 16 rule 47: a statement has 5 seconds and one more, and nothing is saved", async (s) => {
        await using db = await desk(s, engine);
        db.proxy.plan({ at: /insert into/, does: "hold" });
        let calls = 0;
        const run = (session: Session) => {
          calls += 1;
          return add(session, 1);
        };
        isAbout(await failsAfter(() => db.transaction(acme, run), unavailable), 6000);
        assert.equal(calls, 1);
        assert.deepEqual(await db.saved(), []);
      }),
      t.test("RFC 16 rule 47: the start of a transaction counts too, and the function never runs", async (s) => {
        await using db = await desk(s, engine);
        db.proxy.plan({ at: start, does: "hold" });
        const run = async () => assert.fail("it ran");
        isAbout(await failsAfter(() => db.transaction(acme, run, { statementMs: 500 }), unavailable), 1500);
      }),
      t.test("RFC 16 rule 48: saving has 5 seconds, and then nobody knows", async (s) => {
        await using db = await desk(s, engine);
        db.proxy.plan({ at: /COMMIT(?!T)/, does: "hold" });
        let calls = 0;
        const run = (session: Session) => {
          calls += 1;
          return add(session, 1);
        };
        isAbout(await failsAfter(() => db.transaction(acme, run, { statementMs: 500 }), unknown), 5000);
        assert.equal(calls, 1);
        assert.deepEqual(await db.saved(), [1]);
      }),
      t.test(
        "RFC 16 rule 50: undoing hangs: the caller hears its own error, and the next call finds nothing",
        async (s) => {
          await using db = await desk(s, engine);
          db.proxy.plan({ at: /ROLLBACK/, does: "hold" });
          const own = new Error("thrown by the function");
          const run = async (session: Session) => {
            await add(session, 1);
            throw own;
          };
          isAbout(await failsAfter(() => db.transaction(acme, run, { statementMs: 500 }), own), 1500);
          db.proxy.plan(undefined);
          assert.deepEqual(await db.read(acme, ids), []);
        },
      ),
      t.test("RFC 16 rule 47: an answer that comes too late is nobody's", async (s) => {
        await using db = await desk(s, engine);
        await db.transaction(acme, (session) => add(session, 1));
        db.proxy.plan({ at: /select/, does: "hold" });
        await assert.rejects(db.read(acme, ids, { statementMs: 200 }), unavailable);
        db.proxy.plan(undefined);
        assert.ok(db.proxy.kept() > 0);
        await db.transaction(acme, async (session) => {
          await add(session, 2);
          db.proxy.letGo();
          assert.deepEqual(await ids(session), [1, 2]);
        });
        assert.deepEqual(await db.read(acme, ids), [1, 2]);
      }),
      t.test("RFC 16 rule 47: the longest limit does not end at once", async (s) => {
        await using db = await desk(s, engine);
        assert.deepEqual(await db.read(acme, ids, { statementMs: 2 ** 31 - 1 }), []);
      }),
    ]);
  });
}
