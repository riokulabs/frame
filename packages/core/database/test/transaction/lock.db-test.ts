import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Connection, type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import { lockStatement } from "../../src/transaction/lock.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { builders } from "../support/statements.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const birch = "019b0000-0000-7000-8000-00000000000b";
const idOf = (n: number) => `019b0000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const [one, two, three] = [idOf(1), idOf(2), idOf(3)];

/** Waits for a row for 50 milliseconds at most on PostgreSQL, and not at all on MariaDB. */
const hasty = { postgres: "SET lock_timeout = '50ms'", mariadb: "SET innodb_lock_wait_timeout = 0" };
const patient = { postgres: "SET lock_timeout = '9s'", mariadb: "SET innodb_lock_wait_timeout = 9" };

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
  const side = async (waits: Record<Engine, string>) => {
    const pool = await openPool({ ...options, max: 1 });
    pools.push(pool);
    // Within each call, because the pool cleans a connection between two of them.
    const use: Pool["use"] = (run) =>
      pool.use(async (connection: Connection) => {
        await connection.query(waits[engine], []);
        return run(connection);
      });
    return callsOf(engine, { ...pool, use });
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
const answer = ({ build, run, workspaceId }: Session, id: string, ticket: string) =>
  run(build.insertInto("message").values({ workspace_id: workspaceId, id, ticket_id: ticket }));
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
  test(`${engine}: RFC 16 rule 34: the statement of a lock`, () => {
    const texts = {
      postgres:
        'select "id" from "ticket" where "workspace_id" = $1 and "id" in ($2, $3) order by "id" for no key update',
      mariadb:
        "select `id` from `ticket` force index (primary) where `workspace_id` = ? and `id` in (?, ?) order by `id` for update",
    };
    const statement = lockStatement({ build: builders[engine], workspaceId: acme }, engine, "ticket", [two, one]);
    assert.deepEqual(statement, { sql: texts[engine], parameters: [acme, two, one] });
  });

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

  test(`${engine}: RFC 16 rule 34: a lock holds up only who wants the same row`, async (t) => {
    await using db = await desk(t, engine);
    const [mine, others, third] = [await db.side(patient), await db.side(hasty), await db.side(hasty)];
    const several = [2, 4, 5, 6, 7, 8, 9].map(idOf);
    await mine.transaction(acme, async (session) => {
      await session.lock("ticket", [one]);
      await others.transaction(acme, async (other) => {
        // A new row, which nobody else can see yet, holds up no lock either.
        await add(other, idOf(11));
        // Several, because MariaDB looks a single one up by itself.
        assert.deepEqual(await other.lock("ticket", several), several);
        assert.deepEqual(await third.transaction(acme, (last) => last.lock("ticket", [three])), [three]);
      });
      await assert.rejects(
        others.transaction(acme, (other) => other.lock("ticket", [one])),
        { code: "database.conflict" },
      );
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

  test(`${engine}: RFC 16 rules 33 and 35: with the same rows in another order, and a record that points to one, nobody has to begin again`, async (t) => {
    await using db = await desk(t, engine);
    const sides = [await db.side(patient), await db.side(patient)];
    let calls = 0;
    const work = (side: number, ids: readonly string[]) =>
      Array.from({ length: 20 }, (_, n) => n).reduce(async (before, n) => {
        await before;
        await sides[side]?.transaction(acme, async (session) => {
          calls += 1;
          await session.lock("ticket", ids);
          await answer(session, `019b0000-0000-7000-8000-00000000${side + 1}0${String(n).padStart(2, "0")}`, one);
          await vote(session, two);
          await vote(session, one);
        });
      }, Promise.resolve());
    await Promise.all([work(0, [one, two]), work(1, [two, one])]);
    assert.equal(calls, 40);
    assert.equal(await sides[0]?.read(acme, (session) => votesOf(session, one)), 40);
  });

  test(`${engine}: RFC 16 rule 32: a change counts the rows that it found, also when nothing is new in them`, async (t) => {
    await using db = await desk(t, engine);
    const { transaction } = await db.side(patient);
    const count = await transaction(acme, ({ build, run }) =>
      run(build.updateTable("ticket").set({ votes: 0 }).where("workspace_id", "=", acme)),
    );
    assert.equal(count, 10);
  });
}

if (engines.includes("postgres")) {
  test("postgres: RFC 16 rule 34: a new record that points to a locked one does not wait", async (t) => {
    await using db = await desk(t, "postgres");
    const [mine, others] = [await db.side(patient), await db.side(hasty)];
    await mine.transaction(acme, async (session) => {
      await session.lock("ticket", [one]);
      assert.equal(await others.transaction(acme, (other) => answer(other, two, one)), 1);
    });
  });
}
