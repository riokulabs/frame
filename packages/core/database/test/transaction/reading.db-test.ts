import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import { readingOn } from "../../src/transaction/reading.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";

async function desk(t: TestContext, engine: Engine) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 2 });
  await pool.use(({ query }) => query("CREATE TABLE ticket (workspace_id uuid, id bigint PRIMARY KEY)", []));
  // Both connections are open before a test begins. To open one can take longer than a request waits for its next question.
  await Promise.all([1, 2].map(() => pool.use(({ query }) => query("SELECT 1", []))));
  const calls = callsOf(engine, pool);
  const add = (id: number) =>
    calls.transaction(acme, ({ build, run }) => run(build.insertInto("ticket").values({ workspace_id: acme, id })));
  const change = (sql: string) => pool.use(({ query }) => query(sql, []));
  return { calls, add, change, read: calls.read, [Symbol.asyncDispose]: () => pool.close(AbortSignal.timeout(2000)) };
}
const ids = async ({ build, rows }: Session) => {
  const all = build.selectFrom("ticket").select("id").where("workspace_id", "=", acme).orderBy("id");
  return (await rows(all, { id: "integer" })).map(({ id }) => id);
};

for (const engine of engines) {
  test(`${engine}: all questions of a request see one moment, until one fails or nobody asks for a while`, async (t) => {
    await using db = await desk(t, engine);
    const { add } = db;
    const { read, end } = readingOn(db.calls);
    assert.deepEqual(await read(acme, ids), []);
    await add(1);
    assert.deepEqual(await read(acme, ids), []);
    const wrong = ({ build, rows }: Session) =>
      rows(build.selectFrom("nowhere").select("id").where("workspace_id", "=", acme), { id: "id" });
    const [failed, next] = await Promise.allSettled([read(acme, wrong), read(acme, ids)]);
    assert.deepEqual([failed.status, next], ["rejected", { status: "fulfilled", value: [1] }]);
    await add(2);
    await pause(50);
    assert.deepEqual(await read(acme, ids), [1, 2]);
    // It would wait for the question in which it stands.
    await assert.rejects(
      read(acme, () => read(acme, ids)),
      TypeError,
    );
    end();
    await assert.rejects(read(acme, ids), TypeError);
  });

  test(`${engine}: a read goes on while a migration changes a table that it has not read yet`, async (t) => {
    await using db = await desk(t, engine);
    const { read, change } = db;
    await change("CREATE TABLE team (workspace_id uuid, id bigint PRIMARY KEY, name int)");
    const required = {
      postgres: "ALTER TABLE team ALTER COLUMN name SET NOT NULL",
      mariadb: "ALTER TABLE team MODIFY COLUMN name int NOT NULL, ALGORITHM=INPLACE, LOCK=NONE",
    };
    let runs = 0;
    const teams = await read(acme, async (session) => {
      runs += 1;
      await ids(session);
      if (runs === 1) {
        await change(required[engine]);
      }
      const all = session.build.selectFrom("team").select("id").where("workspace_id", "=", acme);
      return session.rows(all, { id: "integer" });
    });
    assert.deepEqual(teams, []);
  });

  test(`${engine}: when whoever asked has gone, no further statement starts`, async (t) => {
    await using db = await desk(t, engine);
    const stop = new AbortController();
    const reason = new Error("The caller went away.");
    const { read } = readingOn(db.calls, stop.signal);
    const twice = read(acme, async (session) => {
      await ids(session);
      stop.abort(reason);
      return ids(session);
    });
    await assert.rejects(twice, (error) => error === reason);
    await assert.rejects(read(acme, ids), (error) => error === reason);
  });
}
