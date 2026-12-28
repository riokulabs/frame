import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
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

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 20 and 21: a connection that breaks before saving, and while saving`, async (t) => {
    const cases: readonly { at: RegExp; after?: string; code: string; left: readonly number[] }[] = [
      { at: /insert into/, code: "database.unavailable", left: [] },
      // The server had saved it. Doing it again would do it twice.
      { at: /COMMIT(?!T)/, code: "database.outcome_unknown", left: [1] },
      // It said so, and the connection broke while it was cleaned. MariaDB cleans with a message of its own.
      ...(engine === "postgres" ? [{ at: /COMMIT(?!T)/, after: "COMMIT\0", code: "saved", left: [1] }] : []),
    ];
    for (const { at, after, code, left } of cases) {
      await using db = await desk(t, engine);
      db.proxy.plan({ at, does: "cut", ...(after !== undefined && { after }) });
      let calls = 0;
      const run = (session: Session) => {
        calls += 1;
        return add(session, 1);
      };
      const ended = await db.transaction(acme, run).then(
        () => "saved",
        (error) => error.code,
      );
      assert.equal(ended, code, String(at));
      assert.equal(calls, 1, String(at));
      assert.deepEqual(await db.saved(), left, String(at));
    }
  });

  test(`${engine}: a connection that breaks while nobody uses it does not end the process`, async (t) => {
    await using db = await desk(t, engine);
    await db.transaction(acme, (session) => add(session, 1));
    db.proxy.cut();
    await pause(50);
    // The first one may still get the broken connection.
    const asked = () => db.read(acme, ids);
    assert.deepEqual(await asked().catch(asked), [1]);
  });
}
