import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Database, type Engine, openDatabase, poolOf } from "../../src/connect/connect.ts";
import type { History, Migration } from "../../src/plan/plan.ts";
import { fits, releasesInUse } from "../../src/run/fits.ts";
import { endForm } from "../../src/run/form.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { askServer } from "../support/tables-on-server.ts";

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
  await onServer(poolOf(database), engine, async (query) => {
    await makeJournal(query, engine);
    await endForm(query);
  });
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
}

for (const engine of engines) {
  test(`${engine}: (S) a database whose roles mean something else is refused, and stays as it is`, async (t) => {
    const { options, database } = await prepare(t, engine, ...expanded(1));
    const access = (more = "") => `CREATE TABLE sys_access (workspace_id integer PRIMARY KEY, version bigint${more})`;
    // In a database from before, "owner" was the role that every app has. Now it could be one of the app.
    await askServer(options, access());
    const before = await fits(database, release(1));
    assert.deepEqual([before?.code, before?.where], ["migration.unknown_version", [{ place: "table sys_access" }]]);
    await askServer(options, "DROP TABLE sys_access");
    await askServer(options, access(", form smallint NOT NULL"));
    await askServer(options, "INSERT INTO sys_access (workspace_id, version, form) VALUES (1, 1, 1)");
    assert.equal(await fits(database, release(1)), undefined);
    await askServer(options, "INSERT INTO sys_access (workspace_id, version, form) VALUES (2, 1, 2)");
    assert.equal((await fits(database, release(1)))?.code, "migration.release_too_old");
  });
}
