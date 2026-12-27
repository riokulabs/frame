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
}
