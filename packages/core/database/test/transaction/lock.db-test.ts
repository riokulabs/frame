import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { hasty } from "../support/lock-limit.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const birch = "019b0000-0000-7000-8000-00000000000b";
const idOf = (n: number) => `019b0000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const [one, two, three] = [idOf(1), idOf(2), idOf(3)];

/** As every call waits. */
const patient = (_: Engine, pool: Pool) => pool;

const tables = [
  `CREATE TABLE ticket (workspace_id uuid, id uuid, votes bigint, PRIMARY KEY (workspace_id, id))`,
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

  test(`${engine}: RFC 16 rule 33: who waits for a row then sees what was saved in it`, async (t) => {
    await using db = await desk(t, engine);
    const [mine, others] = [await db.side(patient), await db.side(patient)];
    const seen: string[] = [];
    let waiting: Promise<void> | undefined;
    await mine.transaction(acme, async (session) => {
      await session.lock("ticket", [one]);
      waiting = others.transaction(acme, async (other) => {
        await other.lock("ticket", [one]);
        seen.push(`${await votesOf(other, one)} votes`);
      });
      await vote(session, one);
      // It would have the lock by now if there was none.
      await votesOf(session, two);
      seen.push("saving");
    });
    await waiting;
    assert.deepEqual(seen, ["saving", "1 votes"]);
  });
}

if (engines.includes("postgres")) {
}
