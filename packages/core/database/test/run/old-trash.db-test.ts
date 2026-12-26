// The trash empties itself 30 days after a deletion, for good. Nothing goes that somebody can still restore.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import { type DatabaseOptions, type Engine, openDatabase, openPool } from "../../src/connect/connect.ts";
import { emptyOldTrash } from "../../src/run/old-trash.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";
import { until } from "../support/stopped-runs.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const cedar = "019b0000-0000-7000-8000-00000000000c";
const dune = "019b0000-0000-7000-8000-00000000000d";
const never = new AbortController().signal;
const [hour, days30] = [60, 30 * 24 * 60];
const [old, young] = [days30 + hour + 1, days30 + hour - 1];

interface Deletion {
  readonly workspace?: string;
  /** The first record. The others have the numbers after it. */
  readonly from: number;
  readonly records?: number;
  readonly links?: number;
  readonly minutes?: number;
  readonly form?: number;
}

async function prepare(t: TestContext, engine: Engine) {
  const closing: { close(signal?: AbortSignal): Promise<void> }[] = [];
  t.after(() => Promise.all(closing.map((one) => one.close(AbortSignal.timeout(2000)))));
  const options = await emptyDatabase(t, engine);
  const pool = await openPool({ ...options, max: 3 });
  closing.push(pool);
  const ask = (text: string) => pool.use(async ({ query }) => (await query(text, [])).rows.map((row) => ({ ...row })));
  const built = tablesOf(engine, modelOf());
  assert.ok(built.ok);
  for (const statement of createStatements(engine, built.tables)) {
    await ask(statement);
  }
  const isPostgres = engine === "postgres";
  const ago = (minutes: number) =>
    isPostgres ? `now() - interval '${minutes} minutes'` : `UTC_TIMESTAMP(3) - INTERVAL ${minutes} MINUTE`;
  const name = (word: string) => (isPostgres ? `"${word}"` : `\`${word}\``);
  /** An ID for each of so many rows, from this number on. */
  const ids = (from: number) =>
    isPostgres
      ? `('019b0000-0000-7000-8000-' || lpad((${from} + n)::text, 12, '0'))::uuid`
      : `CAST(CONCAT('019b0000-0000-7000-8000-', LPAD(${from} + seq, 12, '0')) AS uuid)`;
  const series = (count: number) => (isPostgres ? `generate_series(0, ${count - 1}) AS n` : `seq_0_to_${count - 1}`);
  const count = async (table: string, where = "1 = 1") =>
    Number((await ask(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`))[0]?.["n"]);
  return {
    ...{ ask, pool, ago, options, count },
    open: async (from: DatabaseOptions = options) => {
      const database = await openDatabase({ ...from, max: 2 });
      closing.push(database);
      return database;
    },
    /** As deleting leaves it. The ID of the deletion is that of its first record, with a million more. */
    async remove({ workspace = acme, from, records = 1, links = 0, minutes = old, form = 1 }: Deletion) {
      const deletion = idOf(1_000_000 + from);
      await ask(
        `INSERT INTO sys_record (workspace_id, id, collection, state) SELECT '${workspace}', ${ids(from)}, 'app.col_ticket', 'deleted' FROM ${series(records)}`,
      );
      await ask(
        `INSERT INTO sys_trash (workspace_id, record, collection, deletion, at, version, ${name("values")}, form)
         SELECT '${workspace}', ${ids(from)}, 'app.col_ticket', '${deletion}', ${ago(minutes)}, 2, '{"app.fld_title": "private"}', ${form} FROM ${series(records)}`,
      );
      if (links > 0) {
        await ask(
          `INSERT INTO sys_trash_link (workspace_id, deletion, target, record, field, version)
           SELECT '${workspace}', '${deletion}', '${idOf(from)}', ${ids(5_000_000)}, 'app.fld_ticket', 2 FROM ${series(links)}`,
        );
      }
      return deletion;
    },
    /** Each table with its rows, but for those that nothing here can touch. */
    async everything() {
      const all = built.tables.map(({ name: table }) => table);
      const rows = await Promise.all(all.map((table) => ask(`SELECT * FROM ${table}`)));
      return Object.fromEntries(
        all.map((table, index) => [table, (rows[index] ?? []).map((row) => inspect(row)).toSorted()]),
      );
    },
  };
}
type Desk = Awaited<ReturnType<typeof prepare>>;
const goneIn = ({ count }: Desk, workspace: string) =>
  count("sys_record", `workspace_id = '${workspace}' AND state = 'gone'`);

/** A connection whose answers were kept back once keeps back the later ones too. */
async function letGoUntil(proxy: Awaited<ReturnType<typeof proxyTo>>, over: Promise<unknown>): Promise<void> {
  proxy.plan(undefined);
  const timer = setInterval(proxy.letGo, 2);
  await over.finally(() => clearInterval(timer));
}

for (const engine of engines) {
  test(`${engine}: (S) 30 days and an hour after a deletion it goes with its links, in every company, and nothing else changes`, async (t) => {
    const desk = await prepare(t, engine);
    const { ask, ago, remove, open, everything } = desk;
    const companies = [acme, birch, cedar];
    const made = (workspace: string, number: number, minutes: number) =>
      ask(
        `INSERT INTO sys_made (workspace_id, record, collection, at, caller, hash, form)
         VALUES ('${workspace}', '${idOf(number)}', 'app.col_ticket', ${ago(minutes)}, 'member:1', 'sha256:0', 1)`,
      );
    // What stays. The third company has nothing else, and one row of a form that no release here can read.
    for (const workspace of companies) {
      await remove({ workspace, from: 100, records: 3, links: 2, minutes: young });
      await made(workspace, 100, young);
      await ask(
        `INSERT INTO sys_record (workspace_id, id, collection, state) VALUES ('${workspace}', '${idOf(300)}', 'app.col_ticket', 'live')`,
      );
    }
    // The same IDs as those that go, in another company, an hour too young.
    await remove({ workspace: dune, from: 200, records: 3, links: 2, minutes: young });
    await made(dune, 200, young);
    const before = await everything();
    for (const workspace of companies) {
      await remove({ workspace, from: 200, records: 3, links: 2, form: workspace === cedar ? 2 : 1 });
      await made(workspace, 200, old);
    }
    const servers = await Promise.all([open(), open()]);
    await Promise.all(servers.map((server) => emptyOldTrash(server, never)));
    assert.deepEqual(await Promise.all(companies.map((one) => goneIn(desk, one))), [3, 3, 3]);
    await ask("DELETE FROM sys_record WHERE state = 'gone'");
    assert.deepEqual(await everything(), before);
  });

  test(`${engine}: no transaction changes more than 1,000 rows, and what a stop leaves is done the next time`, async (t) => {
    const { remove, open, options, count } = await prepare(t, engine);
    await remove({ from: 1000, records: 500, links: 2500 });
    const proxy = await proxyTo(t, options);
    const database = await open(proxy.options);
    /** Stops it while the first statement of this kind is on its way. */
    const stoppedAt = async (at: RegExp) => {
      const kept = proxy.kept();
      proxy.plan({ at, does: "hold" });
      const stop = new AbortController();
      const stopped = assert.rejects(emptyOldTrash(database, stop.signal), { name: "AbortError" });
      await until("it removes", () => proxy.kept() > kept);
      stop.abort();
      await letGoUntil(proxy, stopped);
    };
    await stoppedAt(/DELETE .*sys_trash_link/su);
    assert.deepEqual(
      [await count("sys_trash_link"), await count("sys_trash"), await count("sys_record", "state = 'deleted'")],
      [1500, 500, 500],
    );
    await emptyOldTrash(await open(), never);
    assert.deepEqual([await count("sys_trash_link"), await count("sys_trash")], [0, 0]);
    // A record has two rows, so 500 of them go at once. Small deletions go together, and none of them in parts.
    for (const from of [2000, 2300, 2600]) {
      await remove({ from, records: 200 });
    }
    const other = await proxyTo(t, options);
    const last = await open(other.options);
    other.plan({ at: /UPDATE sys_record/u, does: "hold" });
    const stop = new AbortController();
    const stopped = assert.rejects(emptyOldTrash(last, stop.signal), { name: "AbortError" });
    await until("it removes", () => other.kept() > 0);
    stop.abort();
    await letGoUntil(other, stopped);
    assert.equal(await count("sys_trash"), 200);
  });

  test(`${engine}: (S) a deletion of which somebody holds one record stays whole, and holds up nobody else`, async (t) => {
    const { remove, open, pool, count } = await prepare(t, engine);
    const held = await remove({ from: 100, records: 3, links: 2 });
    await remove({ from: 200, records: 2 });
    await remove({ workspace: birch, from: 300 });
    const [isHeld, letGo] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const holding = pool.use(async ({ query }) => {
      await query("BEGIN", []);
      await query(`SELECT 1 FROM sys_record WHERE workspace_id = '${acme}' AND id = '${idOf(101)}' FOR UPDATE`, []);
      isHeld.resolve();
      await letGo.promise;
      await query("COMMIT", []);
    });
    await isHeld.promise;
    const database = await open();
    await emptyOldTrash(database, never);
    const ofHeld = `deletion = '${held}'`;
    assert.deepEqual(
      [await count("sys_trash", ofHeld), await count("sys_trash_link", ofHeld), await count("sys_trash")],
      [3, 2, 3],
    );
    letGo.resolve();
    await holding;
    await emptyOldTrash(database, never);
    assert.deepEqual([await count("sys_trash"), await count("sys_trash_link")], [0, 0]);
  });

  test(`${engine}: (S) what came back before the lock stays, also if it was deleted once more meanwhile`, async (t) => {
    const { ask, ago, remove, open, options, count } = await prepare(t, engine);
    await remove({ from: 100, records: 3 });
    const proxy = await proxyTo(t, options);
    const database = await open(proxy.options);
    proxy.plan({ at: /SELECT record, deletion FROM sys_trash /u, does: "hold" });
    const emptying = emptyOldTrash(database, never);
    await until("it has read them", () => proxy.kept() > 0);
    // One is restored. Another one too, and then deleted again.
    await ask(`DELETE FROM sys_trash WHERE record = '${idOf(100)}'`);
    await ask(`UPDATE sys_record SET state = 'live' WHERE id = '${idOf(100)}'`);
    await ask(`UPDATE sys_trash SET deletion = '${idOf(7)}', at = ${ago(1)} WHERE record = '${idOf(101)}'`);
    await letGoUntil(proxy, emptying);
    const states = await ask("SELECT id, state FROM sys_record ORDER BY id");
    assert.deepEqual(
      states.map(({ state }) => state),
      ["live", "deleted", "gone"],
    );
    assert.equal(await count("sys_trash", `record = '${idOf(101)}'`), 1);
    assert.equal(await count("sys_trash"), 1);
  });

  test(`${engine}: a deletion that fails is told, and all others go`, async (t) => {
    const { ask, remove, open, count } = await prepare(t, engine);
    for (const [workspace, from] of [
      [acme, 100],
      [acme, 200],
      [acme, 300],
      [birch, 400],
    ] as const) {
      await remove({ workspace, from });
    }
    const broken = idOf(200);
    if (engine === "postgres") {
      await ask("CREATE FUNCTION no() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''no''; END'");
      await ask(
        `CREATE TRIGGER no BEFORE UPDATE ON sys_record FOR EACH ROW WHEN (OLD.id = '${broken}') EXECUTE FUNCTION no()`,
      );
    } else {
      await ask(
        `CREATE TRIGGER no BEFORE UPDATE ON sys_record FOR EACH ROW
         IF OLD.id = '${broken}' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no'; END IF`,
      );
    }
    await assert.rejects(emptyOldTrash(await open(), never), { code: "database.failed" });
    assert.deepEqual([await count("sys_trash"), await count("sys_trash", `record = '${broken}'`)], [1, 1]);
  });
}
