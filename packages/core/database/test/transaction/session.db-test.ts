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

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 22: no call stands inside the function of another one on the same database`, async (t) => {
    await using db = await desk(t, engine);
    const other = await db.open();
    const refused = { name: "TypeError", message: /inside the function of another one on the same database/ };
    for (const [index, outer] of [db.read, db.transaction].entries()) {
      for (const inner of [db.read, db.transaction]) {
        await outer(acme, async (session) => {
          await assert.rejects(inner(acme, ids), refused);
          await assert.rejects(
            other.read(acme, () => inner(acme, ids)),
            refused,
            "also with another database between them",
          );
          // Nothing failed on the server, so the outer one goes on.
          assert.deepEqual(await ids(session), []);
        });
      }
      await outer(acme, () => other.transaction(acme, (session) => add(session, index)));
      await db.transaction(acme, (session) =>
        session.run(session.build.deleteFrom("ticket").where("workspace_id", "=", acme)),
      );
    }
  });

  test(`${engine}: RFC 16 rule 22: what the function left behind can call when the call is over`, async (t) => {
    await using db = await desk(t, engine);
    const over = Promise.withResolvers<void>();
    let left: Promise<unknown> | undefined;
    await db.transaction(acme, async (session) => {
      await add(session, 1);
      left = over.promise.then(() => db.read(acme, ids));
    });
    over.resolve();
    assert.deepEqual(await left, [1]);
  });

  test(`${engine}: RFC 16 rule 24: a statement that nobody waited for fails, and the caller hears it`, async (t) => {
    await using db = await desk(t, engine);
    await assert.rejects(
      db.transaction(acme, async (session) => {
        await add(session, 1);
        void add(session, 1);
        return "fine";
      }),
      { name: "DatabaseError", code: "database.unique" },
    );
    assert.deepEqual(await db.read(acme, ids), []);
  });

  test(`${engine}: RFC 16 rule 26: aborted before it began, the function never runs`, async (t) => {
    await using db = await desk(t, engine);
    const reason = new Error("The caller went away.");
    for (const call of [db.read, db.transaction]) {
      const run = async () => assert.fail("it ran");
      await assert.rejects(call(acme, run, { signal: AbortSignal.abort(reason) }), (error) => error === reason);
    }
  });

  test(`${engine}: RFC 16 rule 26: aborted during a statement, no further one starts and nothing is saved`, async (t) => {
    await using db = await desk(t, engine);
    const holder = await db.open();
    await db.transaction(acme, (session) => add(session, 1));
    const [stop, reason, seen] = [new AbortController(), new Error("The caller went away."), [] as unknown[]];
    const stopped = Promise.withResolvers<void>();
    let call: Promise<unknown> | undefined;
    // It holds the row until the other one was stopped, and lets it go when it is saved.
    await holder.transaction(acme, async (holding) => {
      await touch(holding, 1);
      const run = async (session: Session) => {
        await add(session, 2);
        const waiting = touch(session, 1);
        stop.abort(reason);
        stopped.resolve();
        await waiting.catch(() => {});
        seen.push(await add(session, 3).catch((error: unknown) => error));
      };
      call = db.transaction(acme, run, { signal: stop.signal });
      call.catch(() => {});
      await stopped.promise;
    });
    await assert.rejects(call ?? Promise.resolve(), (error) => error === reason);
    assert.deepEqual(seen, [reason]);
    assert.deepEqual(await db.read(acme, ids), [1]);
  });

  test(`${engine}: RFC 16 rule 26: aborted while the function waits for something else, the call ends`, async (t) => {
    await using db = await desk(t, engine);
    const [stop, reason] = [new AbortController(), new Error("The caller went away.")];
    const never = new Promise<never>(() => {});
    const run = async (session: Session) => {
      await add(session, 1);
      stop.abort(reason);
      return never;
    };
    await assert.rejects(db.transaction(acme, run, { signal: stop.signal }), (error) => error === reason);
    assert.deepEqual(await db.read(acme, ids), []);
  });

  test(`${engine}: RFC 16 rule 26: aborted after saving began, it is saved, and the caller hears that`, async (t) => {
    await using db = await desk(t, engine);
    const stop = new AbortController();
    const use: Pool["use"] = (run) =>
      db.pool.use((connection) =>
        run({
          ...connection,
          query(text, values) {
            const answer = connection.query(text, values);
            if (text === "COMMIT") {
              stop.abort(new Error("too late"));
            }
            return answer;
          },
        }),
      );
    const { transaction } = callsOf(engine, { ...db.pool, use });
    assert.equal(await transaction(acme, (session) => add(session, 1), { signal: stop.signal }), 1);
    assert.equal(stop.signal.aborted, true);
    assert.deepEqual(await db.read(acme, ids), [1]);
  });

  test(`${engine}: RFC 39 rule 12: the clock of the database goes on inside a transaction`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, async (session) => {
      const first = await session.now();
      assert.match(first, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      assert.ok(Math.abs(Date.parse(first) - Date.now()) < 60_000, first);
      let later = first;
      // A few milliseconds at most. A clock that stands still would never leave this loop, so it has an end.
      for (let asked = 0; later === first && asked < 1000; asked += 1) {
        later = await session.now();
      }
      assert.ok(later > first, later);
    });
  });
}
