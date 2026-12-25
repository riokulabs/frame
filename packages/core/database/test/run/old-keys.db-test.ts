// Old repeat keys go, with the answers that were saved for them. None goes that somebody can still use.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type DatabaseOptions, type Engine, openDatabase, openPool } from "../../src/connect/connect.ts";
import { deleteOldKeys } from "../../src/run/old-keys.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";
import { until } from "../support/stopped-runs.ts";
import { acme, birch, idOf } from "../support/tables.ts";

const cedar = "019b0000-0000-7000-8000-00000000000c";
const never = new AbortController().signal;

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
  const name = isPostgres ? '"key"' : "`key`";
  const ago = (minutes: number) =>
    isPostgres ? `now() - interval '${minutes} minutes'` : `UTC_TIMESTAMP(3) - INTERVAL ${minutes} MINUTE`;
  const columns = `(workspace_id, caller, action, ${name}, input_hash, answer, form, saved_at)`;
  const values = (workspace: string, key: string, minutes: number) =>
    `'${workspace}', 'ana', 'ticket.create', ${key}, 'sha256:0', '{"title": "private"}', 1, ${ago(minutes)}`;
  return {
    ...{ ask, pool, name, ago },
    open: async (from: DatabaseOptions = options) => {
      const database = await openDatabase({ ...from, max: 2 });
      closing.push(database);
      return database;
    },
    options,
    save: (workspace: string, key: string, minutes: number) =>
      ask(`INSERT INTO sys_request_key ${columns} VALUES (${values(workspace, `'${key}'`, minutes)})`),
    /** Many at once, `key-1` and so on. */
    saveMany: (workspace: string, count: number, minutes: number, begin = "key") =>
      ask(
        `INSERT INTO sys_request_key ${columns} SELECT ${values(workspace, isPostgres ? `'${begin}-' || n` : `CONCAT('${begin}-', seq)`, minutes)} ` +
          (isPostgres ? `FROM generate_series(1, ${count}) AS n` : `FROM seq_1_to_${count}`),
      ),
    keys: async () =>
      (await ask(`SELECT ${name} AS name FROM sys_request_key`)).map((row) => String(row["name"])).toSorted(),
    count: async () => Number((await ask("SELECT COUNT(*) AS n FROM sys_request_key"))[0]?.["n"]),
  };
}
const hour = 60;

/** A connection whose answers were kept back once keeps back the later ones too. */
async function letGoUntil(proxy: Awaited<ReturnType<typeof proxyTo>>, over: Promise<unknown>): Promise<void> {
  proxy.plan(undefined);
  const timer = setInterval(proxy.letGo, 2);
  await over.finally(() => clearInterval(timer));
}

for (const engine of engines) {
  test(`${engine}: a key that a request renews after it was found, and before it is deleted, stays`, async (t) => {
    const { ask, open, options, save, name, ago } = await prepare(t, engine);
    await save(acme, "renewed", 26 * hour);
    await save(acme, "old", 26 * hour);
    const proxy = await proxyTo(t, options);
    const database = await open(proxy.options);
    proxy.plan({ at: /ORDER BY saved_at/, does: "hold" });
    const deleting = deleteOldKeys(database, never);
    await until("both were found", () => proxy.kept() > 0);
    await ask(`DELETE FROM sys_request_key WHERE ${name} = 'renewed'`);
    await save(acme, "renewed", 0);
    await letGoUntil(proxy, deleting);
    const rows = await ask(`SELECT ${name} AS name FROM sys_request_key WHERE saved_at > ${ago(1)}`);
    assert.deepEqual(rows, [{ name: "renewed" }]);
  });

  test(`${engine}: 1,000 go in one transaction, over all workspaces, until none is left, and a stop lets no other one begin`, async (t) => {
    const { ask, open, options, save, saveMany, count, keys, name } = await prepare(t, engine);
    await saveMany(acme, 1200, 26 * hour);
    await saveMany(birch, 700, 26 * hour);
    await saveMany(cedar, 600, 25 * hour + 1);
    // One hour longer than a key counts, for a request that still waits.
    await save(birch, "just over a day", 24 * hour + 30);
    await save(cedar, "young", 23 * hour);
    // The IDs of two signed messages that came 26 hours ago. One counts for 30 days, so it is written as saved 29 days later.
    await save(acme, "message for 30 days", (26 - 29 * 24) * hour);
    await save(acme, "message for good", 26 * hour);
    await ask(`UPDATE sys_request_key SET saved_at = '9999-12-31 00:00:00' WHERE ${name} = 'message for good'`);
    const proxy = await proxyTo(t, options);
    const database = await open(proxy.options);
    proxy.plan({ at: /DELETE FROM sys_request_key/, does: "hold" });
    const stop = new AbortController();
    const stopped = assert.rejects(deleteOldKeys(database, stop.signal), { name: "AbortError" });
    await until("it deletes", () => proxy.kept() > 0);
    stop.abort();
    await letGoUntil(proxy, stopped);
    assert.equal(await count(), 1504);
    await Promise.all([deleteOldKeys(database, never), deleteOldKeys(await open(), never)]);
    assert.deepEqual(await keys(), ["just over a day", "message for 30 days", "message for good", "young"]);
  });

  test(`${engine}: the key of a job stays as long as the job, also with a part, and nobody else's`, async (t) => {
    const { ask, open, save, saveMany, keys, ago } = await prepare(t, engine);
    const old = 240 * hour;
    await ask(
      `INSERT INTO sys_job (workspace_id, id, name, state, at, first_due, input, asker, request, try, lost, form)
       VALUES ('${acme}', '${idOf(1)}', 'ticket.confirm', 'parked', ${ago(old)}, ${ago(old)}, '{}', '{}', 'r', 0, 0, 1)`,
    );
    for (const key of [idOf(1), `${idOf(1)}:mail`, `${idOf(1)}0`, `${idOf(2)}:mail`, "a:b"]) {
      await save(acme, key, old);
    }
    await save(birch, `${idOf(1)}:of birch`, old);
    // More than go at once: those that stay must not stop it.
    await saveMany(acme, 1100, old, idOf(1) + ":part");
    await saveMany(acme, 5, 26 * hour);
    const database = await open();
    await deleteOldKeys(database, never);
    const left = await keys();
    assert.deepEqual(
      [left.length, left.filter((key) => !key.includes(":part-"))],
      [1102, [idOf(1), `${idOf(1)}:mail`]],
    );
    await ask("DELETE FROM sys_job");
    await deleteOldKeys(database, never);
    assert.deepEqual(await keys(), []);
  });

  test(`${engine}: requests that save keys meanwhile do not wait, and a key that one of them holds does not stop the rest`, async (t) => {
    const { open, pool, save, saveMany, keys, name } = await prepare(t, engine);
    await saveMany(acme, 5000, 26 * hour);
    await save(acme, "held", 27 * hour);
    const database = await open();
    const isHeld = Promise.withResolvers<void>();
    const letGo = Promise.withResolvers<void>();
    const holding = pool.use(async ({ query }) => {
      await query("BEGIN", []);
      await query(
        `SELECT 1 FROM sys_request_key WHERE workspace_id = '${acme}' AND caller = 'ana' AND action = 'ticket.create' AND ${name} = 'held' FOR UPDATE`,
        [],
      );
      isHeld.resolve();
      await letGo.promise;
      await query("COMMIT", []);
    });
    await isHeld.promise;
    let isOver = false;
    const deleting = deleteOldKeys(database, never).finally(() => {
      isOver = true;
    });
    let slowest = 0;
    let saved = 0;
    while (!isOver) {
      const from = performance.now();
      await save(acme, `new-${saved}`, 0);
      slowest = Math.max(slowest, performance.now() - from);
      saved += 1;
    }
    await deleting;
    letGo.resolve();
    await holding;
    const left = await keys();
    assert.deepEqual(
      left.filter((key) => !key.startsWith("new-")),
      ["held"],
    );
    assert.equal(left.length, saved + 1);
    assert.ok(saved > 1 && slowest < 200, `${saved} saved, the slowest took ${slowest} ms`);
  });
}
