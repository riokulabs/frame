import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type Database, type Engine, openDatabase, poolOf } from "../../src/connect/connect.ts";
import type { History, Migration } from "../../src/plan/plan.ts";
import { announce, fits, releasesInUse, withdraw } from "../../src/run/fits.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

/** Only the name and the hash of a file count here. */
const release = (...numbers: readonly number[]): History => ({
  finished: numbers.map((number) => ({
    name: `2026010${number}000000-step`,
    migration: { hash: hashOf(number) } as Migration,
  })),
});
const hashOf = (number: number) => `sha256:${String(number).repeat(64)}`;
const releases = { "1": release(1), "1, 2": release(1, 2), "1, 2, 3": release(1, 2, 3) };
const at = "'2026-01-01 00:00:00'";
const [mine, other, third] = [idOf(1), idOf(2), idOf(3)];

async function open(t: TestContext, engine: Engine) {
  let opened: Database | undefined;
  // Before the database is made, because it is dropped after that, and nobody may be connected then.
  t.after(() => opened?.close());
  const options = await emptyDatabase(t, engine);
  opened = await openDatabase(options);
  return { options, database: opened };
}

/** A database with the tables of a run. `lines` are "<migration> <part> <step> <finished or not>". */
async function prepare(t: TestContext, engine: Engine, ...lines: readonly string[]) {
  const { options, database } = await open(t, engine);
  await onServer(poolOf(database), engine, (query) => makeJournal(query, engine));
  const write = async (...more: readonly string[]) => {
    for (const line of more) {
      const [number, part, step, end] = line.split(" ");
      await askServer(
        options,
        `INSERT INTO sys_migration (migration, part, step, name, started_at, finished_at) VALUES
          ('${hashOf(Number(number))}', '${part}', '${step}', '2026010${number}000000-step', ${at},
          ${end === "finished" ? at : "NULL"})`,
      );
    }
  };
  await write(...lines);
  // A run has the lease, so its beginning counts.
  await askServer(
    options,
    `INSERT INTO sys_migration_lease (id, holder, expires_at) VALUES (1, 1, ${age[engine](-60)})`,
  );
  const inUse = () =>
    onServer(poolOf(database), engine, async (query) => [...(await releasesInUse(query, engine))].toSorted());
  const rows = async () => (await askServer(options, "SELECT id FROM sys_process ORDER BY id")).map(({ id }) => id);
  return { options, database, write, inUse, rows };
}
const expanded = (number: number) => [`${number} expand begin finished`, `${number} expand end finished`];
const contracting = (number: number) => `${number} contract begin finished`;
const age = {
  // Below zero it is still to come.
  postgres: (s: number) => `now() - interval '${s} seconds'`,
  mariadb: (s: number) => `UTC_TIMESTAMP(3) - INTERVAL ${s} SECOND`,
};

for (const engine of engines) {
  test(`${engine}: RFC 19 rule 38: three releases against three states of the database`, async (t) => {
    const states = {
      "1 is contracted, 2 is not finished": [
        ...expanded(1),
        contracting(1),
        "2 expand begin finished",
        "2 expand end started",
      ],
      "2 is expanded": [...expanded(1), contracting(1), ...expanded(2)],
      "contracting 2 has begun": [...expanded(1), contracting(1), ...expanded(2), contracting(2)],
    };
    const found: Record<string, Record<string, string>> = {};
    for (const [state, lines] of Object.entries(states)) {
      const { database } = await prepare(t, engine, ...lines);
      const answers: [string, string][] = [];
      for (const [name, history] of Object.entries(releases)) {
        answers.push([name, (await fits(database, history))?.code ?? "fits"]);
      }
      found[state] = Object.fromEntries(answers);
    }
    const [notApplied, tooOld] = ["migration.not_applied", "migration.release_too_old"];
    assert.deepEqual(found, {
      "1 is contracted, 2 is not finished": { "1": "fits", "1, 2": notApplied, "1, 2, 3": notApplied },
      "2 is expanded": { "1": "fits", "1, 2": "fits", "1, 2, 3": notApplied },
      "contracting 2 has begun": { "1": tooOld, "1, 2": "fits", "1, 2, 3": notApplied },
    });
  });

  test(`${engine}: RFC 19 rule 38: the answer names the files that are missing, or the newer migration`, async (t) => {
    const { database, write } = await prepare(t, engine, ...expanded(1));
    assert.deepEqual(await fits(database, release(1, 2, 3)), {
      code: "migration.not_applied",
      message: "This database does not have all migrations of this release yet.",
      where: [{ file: "migrations/20260102000000-step.json" }, { file: "migrations/20260103000000-step.json" }],
      fix: "Expand the database with the files of this release.",
    });
    // Waiting would not help a release that lacks one and is too old.
    await write(...expanded(2), contracting(2));
    assert.deepEqual(await fits(database, release(1, 3)), {
      code: "migration.release_too_old",
      message: "This database was changed for a newer release, and what this one uses may be gone.",
      where: [{ place: "migration 20260102000000-step" }],
      fix: "Start a newer release, or go back to a backup.",
    });
  });

  test(`${engine}: RFC 19 rules 38, 40 and 41: without the tables nothing is applied, and nothing is made`, async (t) => {
    const { options, database } = await open(t, engine);
    for (const history of [release(1), release()]) {
      assert.equal((await fits(database, history))?.code, "migration.not_applied");
    }
    await announce(database, release(1), mine);
    await withdraw(database, mine);
    assert.deepEqual(await tablesOnServer(options), {});
  });

  test(`${engine}: RFC 19 rule 37: a process counts until a minute after its last word, by the clock of the database`, async (t) => {
    const { options, database, inUse, rows } = await prepare(t, engine);
    const seen = (id: string, seconds: number) =>
      askServer(options, `UPDATE sys_process SET seen_at = ${age[engine](seconds)} WHERE id = '${id}'`);
    await announce(database, release(1), other);
    await announce(database, release(1, 2), third);
    assert.deepEqual(await inUse(), [hashOf(1), hashOf(2)]);
    await seen(other, 60);
    await seen(third, 58);
    // The clock of this computer does not count.
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 3_600_000 });
    assert.deepEqual(await inUse(), [hashOf(2)]);
    assert.deepEqual(await rows(), [other, third]);
    await announce(database, release(1, 2, 3), mine);
    assert.deepEqual(await rows(), [mine, other, third]); // It may still live: perhaps the database was away.
    await seen(other, 24 * 3600);
    await announce(database, release(1, 2, 3), mine);
    assert.deepEqual(await rows(), [mine, third]);
    assert.deepEqual(await inUse(), [hashOf(2), hashOf(3)]);
    // It speaks again, now with another release.
    await seen(mine, 58);
    await announce(database, release(1), mine);
    await new Promise((go) => setTimeout(go, 2100));
    assert.deepEqual(await inUse(), [hashOf(1)]);
  });

  test(`${engine}: RFC 19 rule 37: a process that stops takes away its own row and no other`, async (t) => {
    const { database, rows } = await prepare(t, engine);
    await announce(database, release(1), mine);
    await announce(database, release(1), other);
    await withdraw(database, mine);
    assert.deepEqual(await rows(), [other]);
    await withdraw(database, mine);
    assert.deepEqual(await rows(), [other]);
  });

  test(`${engine}: RFC 19 rule 53: the rights of the app's account are enough`, async (t) => {
    const { options, rows } = await prepare(t, engine, ...expanded(1));
    const user = `app_${randomBytes(4).toString("hex")}`;
    const secret = options.password?.reveal() ?? "";
    const [account, make, drop] =
      engine === "postgres"
        ? [user, `CREATE ROLE ${user} LOGIN PASSWORD '${secret}'`, [`DROP OWNED BY ${user}`, `DROP ROLE ${user}`]]
        : [`${user}@'%'`, `CREATE USER ${user}@'%' IDENTIFIED BY '${secret}'`, [`DROP USER ${user}@'%'`]];
    await askServer(
      options,
      make,
      `GRANT SELECT ON sys_migration TO ${account}`,
      `GRANT SELECT ON sys_migration_lease TO ${account}`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON sys_process TO ${account}`,
    );
    const database = await openDatabase({ ...options, user });
    try {
      await announce(database, release(1), mine);
      await announce(database, release(1), mine);
      assert.deepEqual(await rows(), [mine]);
      assert.equal(await fits(database, release(1)), undefined);
      await withdraw(database, mine);
      assert.deepEqual(await rows(), []);
    } finally {
      await database.close();
      await askServer(options, ...drop);
    }
  });
}
