import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { expressionBuilder } from "kysely";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf, DatabaseError } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { hasty } from "../support/lock-limit.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const birch = "019b0000-0000-7000-8000-00000000000b";
const idOf = (n: number) => `019b0000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const [one, two, three] = [idOf(1), idOf(2), idOf(3)];

/** As every call waits. */
const patient = (_: Engine, pool: Pool) => pool;

const tables = [
  `CREATE TABLE ticket (workspace_id uuid, id uuid, version bigint DEFAULT 1, votes bigint, part bigint, fw_part bigint, PRIMARY KEY (workspace_id, id))`,
  `CREATE TABLE message (workspace_id uuid, id uuid, ticket_id uuid, PRIMARY KEY (workspace_id, id),
    FOREIGN KEY (workspace_id, ticket_id) REFERENCES ticket (workspace_id, id))`,
  // Without a second index, MariaDB looks each row up by itself, and naming the primary key would show nothing.
  "CREATE INDEX ticket_votes ON ticket (workspace_id, votes, id)",
];

/** Ten tickets of acme and one of birch, whose ID acme has too. `side` gives the calls of a connection of its own. */
async function desk(t: TestContext, engine: Engine) {
  const options = await emptyDatabase(t, engine);
  const pools: Pool[] = [];
  const side = async (waits: typeof patient) => {
    const pool = await openPool({ ...options, max: 1 });
    pools.push(pool);
    return callsOf(engine, waits(engine, pool));
  };
  const first = await side(patient);
  for (const table of tables) {
    await pools[0]?.use(({ query }) => query(table, []));
  }
  await first.transaction(acme, async (session) => {
    // The last one first, so that the order in the table is not that of the IDs.
    for (let n = 10; n >= 1; n -= 1) {
      await add(session, idOf(n));
    }
  });
  await first.transaction(birch, (session) => add(session, one));
  return {
    side,
    [Symbol.asyncDispose]: async () => {
      await Promise.all(pools.map((pool) => pool.close(AbortSignal.timeout(2000))));
    },
  };
}

const add = ({ build, run, workspaceId }: Session, id: string) =>
  run(build.insertInto("ticket").values({ workspace_id: workspaceId, id, votes: 0 }));
const vote = ({ build, run, workspaceId }: Session, id: string) =>
  run(
    build
      .updateTable("ticket")
      .set((eb) => ({ votes: eb("votes", "+", 1) }))
      .where("workspace_id", "=", workspaceId)
      .where("id", "=", id),
  );
const votesOf = async ({ build, rows, workspaceId }: Session, id: string) => {
  const query = build.selectFrom("ticket").select("votes").where("workspace_id", "=", workspaceId).where("id", "=", id);
  return (await rows(query, { votes: "integer" }))[0]?.votes;
};

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 33 and 68: a lock gives the IDs that exist in the workspace, and locks no others`, async (t) => {
    await using db = await desk(t, engine);
    const [mine, others] = [await db.side(patient), await db.side(hasty)];
    await mine.transaction(acme, async (session) => {
      assert.deepEqual(await session.lock("ticket", []), []);
      assert.deepEqual(await session.lock("ticket", [three, idOf(99), one, three]), [one, three]);
      assert.throws(() => session.lock("ticket` where 1 = 1 #", [one]), TypeError);
      // The same ID in another workspace is free.
      assert.equal(await others.transaction(birch, (other) => vote(other, one)), 1);
    });
    await mine.transaction(birch, async (session) => {
      assert.deepEqual(await session.lock("ticket", [two, one]), [one]);
    });
  });

  test(`${engine}: RFC 16 rule 33: S-055.1 who waits for a row is given what the other one saved in it, or that change would be lost`, async (t) => {
    await using db = await desk(t, engine);
    const [mine, others] = [await db.side(patient), await db.side(patient)];
    const seen: string[] = [];
    let waiting: Promise<void> | undefined;
    await mine.transaction(acme, async (session) => {
      await session.lock("ticket", [one]);
      waiting = others.transaction(acme, async (other) => {
        const found = await other.lockRow("ticket", one, { votes: "integer" });
        seen.push(`${found?.row.votes} votes`);
      });
      await vote(session, one);
      // It would have the lock by now if there was none.
      await votesOf(session, two);
      seen.push("saving");
    });
    await waiting;
    assert.deepEqual(seen, ["saving", "1 votes"]);
  });

  test(`${engine}: (S) S-055.1 a row that does not fit is not locked, and nobody waits for it`, async (t) => {
    await using db = await desk(t, engine);
    const [mine, others] = [await db.side(patient), await db.side(hasty)];
    const shape = { votes: "integer", tickets: "integer" } as const;
    const lockWith = (session: Session, votes: number, version?: number) => {
      const { build } = session;
      // The same table once more, as for a member who changes a member.
      const all = build.selectFrom("ticket as t").select(({ fn }) => fn.countAll().as("count"));
      const beside = all.where("t.workspace_id", "=", acme).as("tickets");
      const fits = expressionBuilder<Record<string, Record<string, unknown>>, string>()("ticket.votes", "=", votes);
      return session.lockRow("ticket", one, shape, version, { fits, beside });
    };
    // Without a version, MariaDB waits before it looks whether a row fits.
    for (const version of engine === "postgres" ? [1, undefined] : [1]) {
      await others.transaction(acme, async (holder) => {
        assert.deepEqual(await holder.lock("ticket", [one]), [one]);
        assert.equal(await mine.transaction(acme, (session) => lockWith(session, 7, version)), undefined);
      });
      const votes = await mine.transaction(acme, async (session) => {
        assert.equal(await lockWith(session, 7, version), undefined);
        // This one gives up at once if the row is still held.
        await others.transaction(acme, (other) => vote(other, one));
        return votesOf(session, one);
      });
      const found = await mine.transaction(acme, (session) => lockWith(session, Number(votes), version));
      assert.deepEqual(found?.row, { votes, tickets: 10 });
    }
  });

  test(`${engine}: S-055.1 of several writes in one message, all are saved or none, and the error is that of the one that was refused`, async (t) => {
    await using db = await desk(t, engine);
    const { transaction } = await db.side(patient);
    const [fresh, other] = [idOf(11), idOf(12)];
    const ticket = ({ build }: Session, id: string, votes: number) =>
      build.insertInto("ticket").values({ workspace_id: acme, id, votes });
    const message = ({ build }: Session, id: string, about: string) =>
      build.insertInto("message").values({ workspace_id: acme, id, ticket_id: about });
    const all = (session: Session, name: "ticket" | "message") =>
      session.rows(session.build.selectFrom(name).select("id").where("workspace_id", "=", acme).orderBy("id"), {
        id: "id",
      });
    await transaction(acme, async (session) => {
      assert.deepEqual(await session.runAll([ticket(session, fresh, 7), message(session, one, fresh)]), [1, 1]);
    });
    // The ID of the first one is free, and that of the second one is taken. MariaDB calls both keys PRIMARY.
    const error = await transaction(acme, (session) =>
      session.runAll([ticket(session, other, 1), message(session, one, fresh)]),
    ).catch((thrown: unknown) => thrown);
    assert.ok(error instanceof DatabaseError && error.code === "database.unique", String(error));
    assert.match(
      error.cause?.statement ?? "",
      engine === "mariadb" ? /^insert into `message`/ : /insert into "message"/,
    );
    await transaction(acme, async (session) => {
      const change = session.build.updateTable("ticket").set({ votes: 9 }).where("workspace_id", "=", acme);
      assert.deepEqual(await session.runAll([change.where("id", "=", other), message(session, two, fresh)]), [0, 1]);
      assert.equal(await votesOf(session, fresh), 7);
      assert.equal((await all(session, "ticket")).length, 11);
      assert.deepEqual(await all(session, "message"), [{ id: one }, { id: two }]);
    });
  });

  test(`${engine}: (S) S-055.1 fields that are called like what the block keeps change in this company alone`, async (t) => {
    await using db = await desk(t, engine);
    const { transaction } = await db.side(patient);
    const own = { votes: 3, part: 5, fw_part: 6 };
    await transaction(acme, async (session) => {
      const { build } = session;
      const change = build.updateTable("ticket").set(own).where("workspace_id", "=", acme).where("id", "=", one);
      const message = build.insertInto("message").values({ workspace_id: acme, id: one, ticket_id: one });
      assert.deepEqual(await session.runAll([change, message]), [1, 1]);
    });
    const shape = { votes: "integer", part: "integer", fw_part: "integer" } as const;
    const seenBy = (workspace: string) =>
      transaction(workspace, async (session) =>
        (await session.whole("ticket", [one, two], shape)).map(({ row }) => row),
      );
    const untouched = { votes: 0, part: null, fw_part: null };
    // Birch has a ticket with the same ID, and no second one.
    assert.deepEqual([await seenBy(acme), await seenBy(birch)], [[own, untouched], [untouched]]);
  });
}
