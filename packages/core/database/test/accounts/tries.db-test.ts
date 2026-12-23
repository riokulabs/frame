// The functions that count tries, on both servers (RFC 52 rules 1, 3, 6 and 7).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type Tries, triesOf } from "../../src/accounts/tries.ts";
import { type Database, type Engine, openDatabase } from "../../src/connect/connect.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { DatabaseError } from "../../src/transaction/errors.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

/** As long as a real one, 43 characters. */
const aboutThe = (name: string) => name.padEnd(43, "x");
const [ana, ben] = [aboutThe("ana"), aboutThe("ben")];
const day = 24 * 60 * 60 * 1000;

async function prepare(t: TestContext, engine: Engine) {
  const opened: Database[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(opened.map((one) => one.close(AbortSignal.timeout(2000)))));
  const options = await emptyDatabase(t, engine);
  const ask = (...statements: string[]) => askServer(options, ...statements);
  const built = tablesOf(engine, modelOf());
  assert.ok(built.ok);
  await ask(...createStatements(engine, built.tables));
  const open = async (user = options.user): Promise<Tries & Pick<Database, "close">> => {
    const database = await openDatabase({ ...options, user, max: 2 });
    opened.push(database);
    return { ...triesOf(database), close: database.close };
  };
  const inSeconds = (seconds: number) =>
    engine === "postgres" ? `now() + interval '${seconds} seconds'` : `UTC_TIMESTAMP(3) + INTERVAL ${seconds} SECOND`;
  const rows = async () => (await ask("SELECT id, about FROM sys_try ORDER BY about, id")).map((row) => ({ ...row }));
  return { options, ask, open, inSeconds, rows, tries: await open() };
}

for (const engine of engines) {
  test(`${engine}: RFC 52 rule 1: tries about one thing count, on each server, until they are removed`, async (t) => {
    const { tries, open, rows } = await prepare(t, engine);
    const other = await open();
    assert.equal(await tries.countTries(ana), 0);
    const first = await tries.addTry(ana, 900);
    const second = await other.addTry(ana, 900);
    const third = await tries.addTry(ben, 900);
    assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    assert.deepEqual(
      [await tries.countTries(ana), await other.countTries(ana), await tries.countTries(ben)],
      [2, 2, 1],
    );
    assert.equal(await tries.countTries(ana.toUpperCase()), 0);
    await other.removeTry(first);
    await other.removeTry(first);
    assert.deepEqual(await rows(), [
      { id: second, about: ana },
      { id: third, about: ben },
    ]);
  });

  test(`${engine}: RFC 52 rule 1: a try ends by the time of the database, whatever the clock of the process says`, async (t) => {
    const { tries, ask, inSeconds } = await prepare(t, engine);
    for (const wrong of [-day, day]) {
      t.mock.timers.enable({ apis: ["Date"], now: Date.now() + wrong });
      const id = await tries.addTry(ana, 900);
      const between = `ends_at > ${inSeconds(890)} AND ends_at <= ${inSeconds(900)}`;
      assert.equal((await ask(`SELECT id FROM sys_try WHERE ${between}`)).length, 1);
      assert.equal(await tries.countTries(ana), 1);
      await ask(`UPDATE sys_try SET ends_at = ${inSeconds(-1)}`);
      assert.equal(await tries.countTries(ana), 0);
      await tries.removeTry(id);
      t.mock.timers.reset();
    }
  });

  test(`${engine}: RFC 52 rule 6: of 10,001 that have ended, 10,000 go, and one that has not ended stays`, async (t) => {
    const { tries, ask, inSeconds, rows } = await prepare(t, engine);
    const ended = Array.from({ length: 10_001 }, (_, index) => {
      // The last one ended last, so it is the one that is left.
      return `('${idOf(index + 1)}', '${ana}', ${inSeconds(index === 10_000 ? -10 : -20)})`;
    });
    await ask(`INSERT INTO sys_try (id, about, ends_at) VALUES ${ended.join(", ")}`);
    const open = await tries.addTry(ben, 900);
    assert.equal(await tries.removeEndedTries(10_000), 10_000);
    assert.deepEqual(await rows(), [
      { id: idOf(10_001), about: ana },
      { id: open, about: ben },
    ]);
    assert.equal(await tries.removeEndedTries(10_000), 1);
    assert.equal(await tries.removeEndedTries(10_000), 0);
    assert.deepEqual(await rows(), [{ id: open, about: ben }]);
  });

  test(`${engine}: (S) RFC 52: to read, add and delete is enough for the account of the app, and it cannot change`, async (t) => {
    const { options, ask, open } = await prepare(t, engine);
    const user = `app_${randomBytes(4).toString("hex")}`;
    const secret = options.password?.reveal() ?? "";
    const [account, make, drop] =
      engine === "postgres"
        ? [user, `CREATE ROLE ${user} LOGIN PASSWORD '${secret}'`, [`DROP OWNED BY ${user}`, `DROP ROLE ${user}`]]
        : [`${user}@'%'`, `CREATE USER ${user}@'%' IDENTIFIED BY '${secret}'`, [`DROP USER ${user}@'%'`]];
    await ask(make, `GRANT SELECT, INSERT, DELETE ON sys_try TO ${account}`);
    const app = await open(user);
    try {
      const id = await app.addTry(ana, 900);
      await app.addTry(ana, -1);
      assert.equal(await app.countTries(ana), 1);
      assert.equal(await app.removeEndedTries(10), 1);
      const change = askServer({ ...options, user }, `UPDATE sys_try SET about = '${ben}'`);
      // What each server says when a right is missing.
      const missing = engine === "postgres" ? "42501" : 1142;
      await assert.rejects(change, (error) => {
        assert.ok(error instanceof DatabaseError);
        assert.equal(error.cause?.code, missing);
        return true;
      });
      await app.removeTry(id);
      assert.equal(await app.countTries(ana), 0);
    } finally {
      await app.close();
      await ask(...drop);
    }
  });

  test(`${engine}: RFC 52 rule 7: without the database each function fails, and none says "no tries"`, async (t) => {
    const { tries } = await prepare(t, engine);
    const id = await tries.addTry(ana, 900);
    await tries.close();
    const calls = [tries.countTries(ana), tries.addTry(ana, 900), tries.removeTry(id), tries.removeEndedTries(1)];
    for (const { status } of await Promise.allSettled(calls)) {
      assert.equal(status, "rejected");
    }
  });
}
