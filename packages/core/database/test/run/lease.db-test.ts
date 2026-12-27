import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { type Lease, type Limits, takeLease } from "../../src/run/lease.ts";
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
