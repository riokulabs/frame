import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type Connection, type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { type Lease, type Limits, takeLease } from "../../src/run/lease.ts";
import { unavailable } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const inSeconds = {
  postgres: (s: number) => `date_trunc('milliseconds', clock_timestamp()) + interval '${s} seconds'`,
  mariadb: (s: number) => `UTC_TIMESTAMP(3) + INTERVAL ${s} SECOND`,
};
const left = {
  postgres: "extract(epoch FROM expires_at - clock_timestamp())",
  mariadb: "TIMESTAMPDIFF(MICROSECOND, UTC_TIMESTAMP(3), expires_at) / 1000000",
};
const isRunning = { name: "RunStopped", problem: { code: "migration.running" } };
const isLost = { name: "RunStopped", problem: { code: "migration.lost_lease" } };
/** Only the code of the problem counts here. */
const stoppedBy = (expected: typeof isLost) => (error: unknown) => {
  assert.ok(error instanceof Error && "problem" in error, String(error));
  assert.equal(error.name, expected.name);
  assert.equal((error.problem as { code: string }).code, expected.problem.code);
  return true;
};

/** A database with a journal. `run` is another run each time, with connections of its own, and `ask` looks from outside. */
async function prepare(t: TestContext, engine: Engine) {
  const options = await emptyDatabase(t, engine);
  const pools: Pool[] = [];
  const leases: Lease[] = [];
  const open = async () => {
    const pool = await openPool({ ...options, max: 2 });
    pools.push(pool);
    return pool;
  };
  const outside = await open();
  const ask = async (text: string) => (await outside.use(({ query }) => query(text, []))).rows;
  await onServer(outside, engine, (query) => makeJournal(query, engine));
  return {
    ask,
    async run(limits?: Limits, change: (pool: Pool) => Pool = (pool) => pool) {
      const lease = await takeLease(change(await open()), engine, limits);
      leases.push(lease);
      return lease;
    },
    /** What the lease would look like after a while. No test waits for it. */
    endsIn: (seconds: number) => ask(`UPDATE sys_migration_lease SET expires_at = ${inSeconds[engine](seconds)}`),
    async lease() {
      const [row] = await ask(`SELECT holder, ${left[engine]} AS left_over FROM sys_migration_lease`);
      return { holder: Number(row?.holder), left: Number(row?.left_over) };
    },
    async tables() {
      const rows = await ask("SELECT table_name AS name FROM information_schema.tables WHERE table_name LIKE 'step%'");
      return rows.map(({ name }) => name);
    },
    async close() {
      await Promise.all(leases.map((lease) => lease.giveBack()));
      await Promise.all(pools.map((pool) => pool.close()));
    },
  };
}

type Prepared = Awaited<ReturnType<typeof prepare>>;
const make = (lease: Lease, name: string) => lease.hold((query) => query(`CREATE TABLE ${name} (a int)`, []));

for (const engine of engines) {
  const withRuns = (name: string, work: (prepared: Prepared, t: TestContext) => Promise<void>) =>
    test(`${engine}: ${name}`, async (t) => {
      const prepared = await prepare(t, engine);
      try {
        await work(prepared, t);
      } finally {
        await prepared.close();
      }
    });

  withRuns("RFC 19 rules 16 and 17: of several runs at once, one gets the lease", async ({ run, lease, endsIn }) => {
    for (const holder of [1, 2, 3]) {
      // The first time there is no row. Then it is one that a dead run left.
      const tries = await Promise.allSettled([run(), run(), run(), run(), run()]);
      const refused = tries.filter((one) => one.status === "rejected");
      assert.equal(refused.length, 4);
      for (const { reason } of refused) {
        stoppedBy(isRunning)(reason);
      }
      const now = await lease();
      assert.equal(now.holder, holder);
      assert.ok(now.left > 50 && now.left <= 60, String(now.left));
      await endsIn(0);
    }
  });

  withRuns("RFC 19 rule 16: giving back ends the time and keeps the row", async ({ run, lease }) => {
    const one = await run();
    await assert.rejects(run(), stoppedBy(isRunning));
    await one.giveBack();
    const after = await lease();
    assert.equal(after.holder, 1);
    assert.ok(after.left <= 0);
    await assert.rejects(make(one, "step_late"), stoppedBy(isLost));
    await run();
    assert.equal((await lease()).holder, 2);
    // The first one does not end the lease of the second.
    await one.giveBack();
    assert.ok((await lease()).left > 50);
  });

  withRuns(
    "RFC 19 rule 16: a run that ended keeps nobody waiting, not even for a part of a millisecond",
    async (prepared) => {
      // The clock of the server stands still, a little before the next millisecond.
      const still = (pool: Pool): Pool => ({
        ...pool,
        use: (work) =>
          pool.use((connection) =>
            work({
              ...connection,
              query: (text, values) =>
                connection.query(
                  text
                    .replaceAll("clock_timestamp()", "timestamptz '2026-12-23 10:00:00.0006+00'")
                    .replaceAll("UTC_TIMESTAMP(3)", "TIMESTAMP'2026-12-23 10:00:00.000'"),
                  values,
                ),
            }),
          ),
      });
      for (const holder of [1, 2]) {
        const one = await prepared.run(undefined, still);
        assert.equal((await prepared.lease()).holder, holder);
        await one.giveBack();
      }
    },
  );

  withRuns("RFC 19 rule 16: a server that says nothing at all is left for another connection", async (prepared) => {
    let silent = 0;
    const falling = (pool: Pool): Pool => ({
      ...pool,
      use: (work) =>
        pool.use((connection) => {
          if (silent === 0) {
            return work(connection);
          }
          silent -= 1;
          const broken = Promise.withResolvers<never>();
          const breakOff = () => {
            connection.breakOff();
            broken.reject(unavailable());
          };
          return work({ ...connection, query: () => broken.promise, breakOff });
        }),
    });
    await prepared.run({ renewMs: 50, idleMs: 20_000, answerMs: 50 }, falling);
    silent = 1;
    await prepared.endsIn(31);
    for (let tries = 0; tries < 100 && (await prepared.lease()).left < 50; tries += 1) {
      await sleep(20);
    }
    assert.equal(silent, 0);
    assert.ok((await prepared.lease()).left > 50);
  });

  withRuns("RFC 19 rule 18: a run whose lease was taken changes nothing more", async ({ run, ask, endsIn, tables }) => {
    const one = await run();
    await make(one, "step_1");
    const work = one.hold(async (query) => {
      await query("CREATE TABLE step_2 (a int)", []);
      await endsIn(0);
      await run();
      await query("INSERT INTO sys_process SELECT * FROM sys_process", []);
      await query("CREATE TABLE step_3 (a int)", []);
    });
    await assert.rejects(work, stoppedBy(isLost));
    const writes = one.hold((query) =>
      query(
        `INSERT INTO sys_migration (migration, part, step, name, started_at)
         VALUES ('sha256:a', 'expand', 'begin', '0001', '2026-01-01 00:00:00')`,
        [],
      ),
    );
    await assert.rejects(writes, stoppedBy(isLost));
    assert.deepEqual((await tables()).toSorted(), ["step_1", "step_2"]);
    assert.deepEqual(await ask("SELECT step FROM sys_migration"), []);
  });

  withRuns("RFC 19 rule 18: a step needs 30 more seconds", async ({ run, endsIn, tables }) => {
    const one = await run();
    await endsIn(29);
    await assert.rejects(make(one, "step_1"), stoppedBy(isLost));
    await endsIn(35);
    await make(one, "step_2");
    assert.deepEqual(await tables(), ["step_2"]);
  });

  withRuns("RFC 19 rule 16: it is renewed while a step runs, also after its connection broke", async (prepared) => {
    const { run, lease, endsIn } = prepared;
    let broken = 0;
    const breaking = (pool: Pool): Pool => ({
      ...pool,
      use: (work) => {
        if (broken > 0) {
          broken -= 1;
          return Promise.reject(unavailable());
        }
        return pool.use(work);
      },
    });
    const one = await run({ renewMs: 50, idleMs: 20_000, answerMs: 10_000 }, breaking);
    const isRenewed = async () => {
      for (let tries = 0; tries < 100 && (await lease()).left < 50; tries += 1) {
        await sleep(20);
      }
      assert.ok((await lease()).left > 50);
    };
    await one.hold(async (query) => {
      await query("SELECT 1", []);
      await endsIn(31);
      await isRenewed();
      broken = 3;
      await endsIn(31);
      await isRenewed();
      assert.equal(broken, 0);
    });
    // One that ran out is not brought back, because another run may be taking it.
    await endsIn(0);
    await sleep(200);
    assert.ok((await lease()).left <= 0);
  });

  withRuns("RFC 19 rule 18: a run that slept before a step does not do it", async ({ run, endsIn, tables }) => {
    // The whole thread sleeps after the question, right before the statement goes out.
    let sleepMs = 1700;
    const sleeping = (pool: Pool): Pool => ({
      ...pool,
      use: (work) =>
        pool.use((connection) => {
          const query: Connection["query"] = (text, values) => {
            if (text.startsWith("CREATE TABLE")) {
              Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, sleepMs);
            }
            return connection.query(text, values);
          };
          return work({ ...connection, query });
        }),
    });
    const one = await run({ renewMs: 15_000, idleMs: 1000, answerMs: 10_000 }, sleeping);
    await assert.rejects(make(one, "step_1"), { name: "DatabaseError" });
    // PostgreSQL has a limit of its own for this.
    const inTransaction = one.hold(async (query) => {
      await query("BEGIN", []);
      await query("CREATE TABLE step_1 (a int)", []);
      await query("COMMIT", []);
    });
    await assert.rejects(inTransaction, { name: "DatabaseError" });
    assert.deepEqual(await tables(), []);
    // With a new connection it asks again. It still has the lease, and then it has not.
    sleepMs = 0;
    await make(one, "step_2");
    await endsIn(0);
    await run();
    await assert.rejects(make(one, "step_3"), stoppedBy(isLost));
    assert.deepEqual(await tables(), ["step_2"]);
  });

  withRuns("RFC 19 rule 44: the clock of the computer does not count", async ({ run, lease, tables }, t) => {
    const real = Date.now();
    for (const [index, hours] of [1, -1].entries()) {
      t.mock.timers.enable({ apis: ["Date"], now: real + hours * 3_600_000 });
      const one = await run();
      await assert.rejects(run(), stoppedBy(isRunning));
      await make(one, `step_${index}`);
      const { left: seconds } = await lease();
      assert.ok(seconds > 50 && seconds <= 60, String(seconds));
      await one.giveBack();
      t.mock.timers.reset();
    }
    assert.equal((await tables()).length, 2);
  });

  withRuns(
    "(S) a run whose connection the server calls by another number stops before its next change",
    async ({ run, tables, lease }) => {
      let added = 0;
      const shared = (pool: Pool): Pool => ({
        ...pool,
        use: (work) =>
          pool.use((connection) =>
            work({
              ...connection,
              async query(text, values) {
                const answer = await connection.query(text, values);
                const rows = answer.rows.map((row) =>
                  row["number"] === undefined ? row : { ...row, number: Number(row["number"]) + added },
                );
                return { ...answer, rows };
              },
            }),
          ),
      });
      const one = await run(undefined, shared);
      const work = one.hold(async (query) => {
        await query("CREATE TABLE step_1 (a int)", []);
        added = 1;
        await query("CREATE TABLE step_2 (a int)", []);
      });
      await assert.rejects(work, stoppedBy({ ...isLost, problem: { code: "migration.shared_connection" } }));
      assert.deepEqual(await tables(), ["step_1"]);
      await one.giveBack();
      assert.ok((await lease()).left <= 0, "the next run can begin at once");
    },
  );
}
