import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as } from "node:timers/promises";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const birch = "019b0000-0000-7000-8000-00000000000b";
const first = "019b0000-0000-7000-8000-000000000001";
const second = "019b0000-0000-7000-8000-000000000002";
const shape = { id: "id", subject: "text" } as const;

/** One connection, so that each call gets the one that the call before it left. */
async function desk(t: TestContext, engine: Engine, max = 1) {
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max });
  const text = "workspace_id uuid NOT NULL, id uuid NOT NULL, subject varchar(100), PRIMARY KEY (workspace_id, id)";
  await pool.use((connection) => connection.query(`CREATE TABLE ticket (${text})`, []));
  return { pool, ...callsOf(engine, pool) };
}
const add = (session: Session, id: string, subject: string | null) =>
  session.run(session.build.insertInto("ticket").values({ workspace_id: session.workspaceId, id, subject }));
const tickets = (session: Session) =>
  session.rows(
    session.build
      .selectFrom("ticket")
      .select(["id", "subject"])
      .where("workspace_id", "=", session.workspaceId)
      .orderBy("id"),
    shape,
  );
/** The test itself closes the pool, so that a connection that is left open fails it. */
const closing = async (pool: Pool, work: () => Promise<void>) => {
  try {
    await work();
  } finally {
    await pool.close(AbortSignal.timeout(2000));
  }
};

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 9, 14 and 31: saves for one workspace, and a value arrives as it was`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      const subject = `it's "here" \\ ; -- $1 ? \``;
      const count = await transaction(acme, async (session) => {
        assert.equal(session.workspaceId, acme);
        assert.equal(await add(session, first, subject), 1);
        assert.equal(await add(session, second, null), 1);
        return 2;
      });
      assert.equal(count, 2);
      assert.deepEqual(await read(acme, tickets), [
        { id: first, subject },
        { id: second, subject: null },
      ]);
      assert.deepEqual(await read(birch, tickets), []);
      const changed = await transaction(acme, (session) =>
        session.run(session.build.updateTable("ticket").set({ subject }).where("workspace_id", "=", acme)),
      );
      assert.equal(changed, 2, "RFC 16 rule 32: also the one that had this text already");
    });
  });

  test(`${engine}: RFC 16 rule 14: undoes all when the function throws, and throws the same`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      for (const thrown of [new Error("no"), "a text", undefined]) {
        const result = await transaction(acme, async (session) => {
          await add(session, first, "a");
          throw thrown;
        }).then(
          () => assert.fail("it was saved"),
          (error: unknown) => ({ error }),
        );
        assert.equal(result.error, thrown);
        assert.deepEqual(await read(acme, tickets), []);
      }
    });
  });

  test(`${engine}: a transaction sees what others saved meanwhile, and a read sees one moment`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine, 2);
    const others = callsOf(engine, { ...pool }); // With the same pool, a call inside another is refused (rule 22).
    await closing(pool, async () => {
      for (const [call, id, sees] of [
        [read, first, false],
        [transaction, second, true],
      ] as const) {
        const [before, after] = await call(acme, async (session) => {
          const old = await tickets(session);
          await others.transaction(acme, (other) => add(other, id, "new"));
          return [old, await tickets(session)];
        });
        assert.equal(
          before?.some((ticket) => ticket.id === id),
          false,
        );
        assert.equal(
          after?.some((ticket) => ticket.id === id),
          sees,
        );
      }
    });
  });

  test(`${engine}: RFC 16 rules 24 and 50: what nobody waited for never reaches the next call`, async (t) => {
    const { pool, read, transaction } = await desk(t, engine);
    await closing(pool, async () => {
      let kept: Session | undefined;
      await assert.rejects(
        transaction(acme, async (session) => {
          kept = session;
          void add(session, first, "forgotten");
          void add(session, first, "this one fails, and must not end the process");
          throw new Error("no");
        }),
        /^Error: no$/,
      );
      assert.deepEqual(await read(acme, tickets), [], "undone");
      await transaction(acme, async (session) => {
        void add(session, second, "forgotten");
      });
      assert.deepEqual(await read(acme, tickets), [{ id: second, subject: "forgotten" }], "saved with the rest");
      assert.ok(kept);
      // Its connection belongs to somebody else by now.
      await assert.rejects(add(kept, first, "late"), { name: "TypeError", message: /after its function ended/ });
      assert.equal((await read(acme, tickets)).length, 1);
    });
  });
}
