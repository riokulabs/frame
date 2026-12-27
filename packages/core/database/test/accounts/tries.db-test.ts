// The functions that count tries, on both servers (RFC 52 rules 1, 3, 6 and 7).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Tries, triesOf } from "../../src/accounts/tries.ts";
import { type Database, type Engine, openDatabase } from "../../src/connect/connect.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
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
}
