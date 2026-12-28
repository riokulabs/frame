import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { isWaitingWith, until } from "../support/two-forms.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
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
    ...{ options, arrived, one: callsOf(engine, pools[0]), two: callsOf(engine, { ...pools[1], use }) },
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

const begins = { postgres: 'insert into "request"', mariadb: "SET STATEMENT innodb_lock_wait_timeout" };

/** The first one claims the key, and ends as `ends` says once the second one waits for it. */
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
    const { options } = db;
    await until(() => isWaitingWith(options, begins[options.engine]), "The second one did not wait.");
    goOn.resolve();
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
      const { said, calls } = await race(db, "undoes");
      assert.deepEqual([said, calls], ["new", 1]);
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
      assert.ok(ms > 1500 && ms < 10_000, `${ms} ms`);
    });
  });
}
