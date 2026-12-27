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
}
