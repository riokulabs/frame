// RFC 16 rules 85 to 92: on PostgreSQL, a statement that comes often has a name. Whoever sends it never hears of that.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool } from "../../src/connect/connect.ts";
import { readingOn } from "../../src/transaction/reading.ts";
import { callsOf, type Session, tryAgain } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const uuid = (last: number) => `019b0000-0000-7000-8000-${String(last).padStart(12, "0")}`;
const [acme, birch] = [uuid(901), uuid(902)] as const;

/** The test itself closes its connections, before their database is removed. */
type Open = (engine?: Engine) => ReturnType<typeof desk>;
const named = (name: string, work: (open: Open) => Promise<void>, engine: Engine = "postgres") => {
  if (!engines.includes(engine)) {
    return;
  }
  test(`${engine}: ${name}`, { timeout: 20_000 }, async (t) => {
    const closing: (() => Promise<void>)[] = [];
    try {
      await work(() => desk(t, engine, closing));
    } finally {
      await Promise.all(closing.map((close) => close()));
    }
  });
};

/** One connection, so that each step finds what the one before it left. `off` counts how often names were switched off. */
async function desk(t: TestContext, engine: Engine, closing: (() => Promise<void>)[]) {
  const off = { times: 0 };
  const onNamesOff = () => {
    off.times += 1;
    throw new Error("Nobody hears this.");
  };
  const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1, onNamesOff });
  closing.push(() => pool.close(AbortSignal.timeout(2000)));
  /** Past the framework, on the same connection. */
  const send = (text: string) => pool.use(async ({ query }) => (await query(text, [])).rows);
  const columns = "workspace_id uuid NOT NULL, id uuid NOT NULL, subject varchar(100)";
  await send(`CREATE TABLE ticket (${columns}, PRIMARY KEY (workspace_id, id), CONSTRAINT one UNIQUE (subject))`);
  await send("CREATE TABLE note (workspace_id uuid NOT NULL, id uuid NOT NULL, PRIMARY KEY (workspace_id, id))");
  /** The texts that the server knows, each once. */
  const known = async () =>
    (await send("SELECT name, statement FROM pg_prepared_statements ORDER BY prepare_time, name")).map((row) => ({
      ...{ name: String(row["name"]), text: String(row["statement"]) },
    }));
  return { ...callsOf(engine, pool), send, known, off };
}
const add = (session: Session, id: number, subject = `ticket ${id}`) =>
  session.run(session.build.insertInto("ticket").values({ workspace_id: session.workspaceId, id: uuid(id), subject }));
/** Another text for one ID, for two and for three. */
const count = async (session: Session, ids = 1) => (await session.whole("ticket", idsTo(ids), { id: "id" })).length;
const idsTo = (last: number) => Array.from({ length: last }, (_, index) => uuid(index + 1));

named("a text goes to the server once for each connection, and its name holds nothing of a request", async (open) => {
  const { transaction, read, known, off } = await open();
  for (const [id, workspace] of [
    [1, acme],
    [2, birch],
    [3, acme],
  ] as const) {
    await transaction(workspace, (session) => add(session, id));
  }
  const names = await known();
  assert.equal(names.length, 1);
  assert.match(names[0]?.name ?? "", /^s_[0-9a-f]{40}$/u);
  assert.match(names[0]?.text ?? "", /^insert into "ticket" /u);
  await read(acme, (session) => session.now());
  assert.doesNotMatch(JSON.stringify(await known()), /019b0000/u);
  assert.equal(off.times, 0);
});

named("the server makes a plan for each use, so that a small workspace never gets that of a huge one", async (open) => {
  const { transaction, read, send } = await open();
  await transaction(acme, (session) => add(session, 1));
  for (let use = 0; use < 8; use += 1) {
    assert.equal(await read(acme, count), 1);
  }
  const plans = "SELECT generic_plans::int AS shared, custom_plans::int AS own FROM pg_prepared_statements";
  assert.deepEqual(await send(`${plans} WHERE statement LIKE 'select%'`), [{ shared: 0, own: 8 }]);
});

named("a connection has at most 100 names, and further texts go without one", async (open) => {
  const { transaction, read, known, off } = await open();
  await transaction(acme, (session) => add(session, 1));
  await read(acme, async (session) => {
    for (let last = 1; last <= 105; last += 1) {
      const own = `id_${last}`;
      const query = session.build.selectFrom("ticket").select(`id as ${own}`).where("workspace_id", "=", acme);
      assert.deepEqual(await session.rows(query, { [own]: "id" }), [{ [own]: uuid(1) }]);
    }
  });
  assert.equal((await known()).length, 100);
  assert.equal(off.times, 0);
});

named(
  "(S) a list of more than 2,000 values gets no name, because its text can take a megabyte on the server",
  async (open) => {
    const { read, known, off } = await open();
    for (const values of [2001, 2500, 10_000]) {
      assert.equal(await read(acme, (session) => count(session, values)), 0);
    }
    assert.deepEqual(await known(), []);
    await read(acme, (session) => count(session, 1000));
    assert.equal((await known()).length, 1);
    assert.equal(off.times, 0);
  },
);

named("(S) after a name that the server lost, all is done once, and there are no names any more", async (open) => {
  const { transaction, read, send, known, off } = await open();
  await transaction(acme, async (session) => [await add(session, 1), await count(session)]);
  const [, looking] = await known();
  await send(`DEALLOCATE "${looking?.name}"`);
  let runs = 0;
  // The third statement meets it, after two that wrote.
  const found = await transaction(acme, async (session) => {
    runs += 1;
    await add(session, 2);
    await add(session, 3);
    return count(session);
  });
  assert.deepEqual([found, runs, off.times], [1, 2, 1]);
  assert.equal(await read(acme, (session) => count(session, 9)), 3);
  const left = await known();
  await read(birch, (session) => count(session, 8));
  assert.deepEqual([await known(), off.times], [left, 1]);
});

named("a name that somebody else has given is no error either, also for ten at once", async (open) => {
  const { transaction, read, send, known } = await open();
  await transaction(acme, (session) => add(session, 1));
  await read(acme, count);
  const name = (await known())[1]?.name;
  const other = await open();
  await other.transaction(acme, (session) => add(session, 1));
  await other.send(`PREPARE "${name}" AS SELECT 1`);
  const answers = await Promise.all(Array.from({ length: 10 }, () => other.read(acme, count)));
  assert.deepEqual([answers, other.off.times], [Array(10).fill(1), 1]);
  assert.ok(send);
});

named("the try without names does not count as one of those after a conflict", async (open) => {
  const { transaction, send, off } = await open();
  await transaction(acme, (session) => add(session, 1));
  await send("DEALLOCATE ALL");
  let runs = 0;
  await transaction(acme, async (session) => {
    runs += 1;
    await add(session, 2);
    if (runs < 5) {
      throw tryAgain();
    }
  });
  assert.deepEqual([runs, off.times], [5, 1]);
});

named(
  "after a migration, only the texts whose answer has another form lose their names, also two in one action",
  async (open) => {
    const { transaction, send, known, off } = await open();
    let runs = 0;
    const both = async (session: Session) => {
      runs += 1;
      return [await count(session, 1), await count(session, 2)];
    };
    await transaction(acme, async (session) => [await add(session, 1), ...(await both(session))]);
    await send("ALTER TABLE ticket ADD COLUMN place varchar(10)");
    // Each of the two costs one more try, once.
    for (const expected of [2, 2, 1]) {
      runs = 0;
      assert.deepEqual([await transaction(acme, both), runs], [[1, 1], expected]);
    }
    await transaction(acme, (session) => add(session, 2));
    assert.equal(off.times, 0);
    assert.equal((await known()).length, 3, "none is taken away");
  },
);

named("in a request that reads, only the question that met the error is asked again", async (open) => {
  const { transaction, read, send, off } = await open();
  await transaction(acme, (session) => add(session, 1));
  await read(acme, count);
  await send("DEALLOCATE ALL");
  const reading = readingOn({ read });
  const asked: string[] = [];
  const ask = (name: string, ids: number) =>
    reading.read(acme, (session) => {
      asked.push(name);
      return count(session, ids);
    });
  assert.deepEqual([await ask("new text", 2), await ask("another", 3), await ask("lost", 1)], [1, 1, 1]);
  await reading.end();
  assert.deepEqual([asked, off.times], [["new text", "another", "lost", "lost"], 1]);
});

for (const engine of engines) {
  named(
    "a refusal at the first use of a text is only that, and names stay",
    async (open) => {
      const { transaction, send, known, off } = await open();
      await send(`INSERT INTO ticket VALUES ('${acme}', '${uuid(1)}', 'taken')`);
      await assert.rejects(
        transaction(acme, (session) => add(session, 2, "taken")),
        { code: "database.unique" },
      );
      await transaction(acme, (session) => add(session, 2, "free"));
      if (engine === "postgres") {
        assert.equal((await known()).length, 1);
      }
      // The server does not even read this one.
      await send("DROP TABLE note");
      const note = (session: Session) =>
        session.run(session.build.insertInto("note").values({ workspace_id: acme, id: uuid(1) }));
      for (let time = 0; time < 2; time += 1) {
        await assert.rejects(transaction(acme, note), { code: "database.failed" });
      }
      await transaction(acme, (session) => add(session, 3));
      assert.equal(off.times, 0);
    },
    engine,
  );
}
