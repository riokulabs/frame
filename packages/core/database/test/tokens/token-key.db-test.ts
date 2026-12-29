// RFC 39 rule 2: the one key for the seals of all tokens of an app.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { hashOf } from "@unpublished/schema";
import { accountsOf } from "../../src/accounts/accounts.ts";
import { type Database, type DatabaseOptions, type Engine, openDatabase, poolOf } from "../../src/connect/connect.ts";
import { expand } from "../../src/run/run.ts";
import { findTokens } from "../../src/tokens/look-up.ts";
import { tokenKeysOf } from "../../src/tokens/tokens.ts";
import { asKept } from "../../src/transaction/kept.ts";
import { staysOf } from "../../src/transaction/settings.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines, onceOf } from "../support/empty-database.ts";
import { historyOf, namesOf, outcomeOf } from "../support/history.ts";
import { proxyTo } from "../support/proxy.ts";
import { idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";
import { until } from "../support/two-forms.ts";

const history = (t: TestContext) => historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);

/** As a server of the app reads it when it starts. */
async function keyIn(options: DatabaseOptions): Promise<string | undefined> {
  const database = await openDatabase(options);
  try {
    const [key, ...others] = await tokenKeysOf(database, true);
    assert.deepEqual(others, []);
    assert.notEqual(key?.canSeal, false, "the only one seals at once");
    return key?.key;
  } finally {
    await database.close();
  }
}

/** 32 bytes as base64url, written in the one way that is right. */
function checkForm(key: string | undefined): void {
  assert.match(key ?? "", /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(key ?? "", "base64url").toString("base64url"), key);
}

for (const engine of engines) {
  test(`${engine}: RFC 39 rule 2: two runs at once and a later one leave one key, and another app has another`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const migrations = await history(t);
    const both = await Promise.all([1, 2].map(() => outcomeOf(expand({ database, history: migrations }))));
    const names = namesOf(migrations);
    for (const outcome of both) {
      assert.ok(
        [names, [], ["migration.running"]].some((one) => one.join() === outcome.join()),
        outcome.join(),
      );
    }
    const key = await keyIn(database);
    checkForm(key);
    assert.deepEqual(await outcomeOf(expand({ database, history: migrations })), []);
    assert.equal(await keyIn(database), key);
    assert.equal((await askServer(database, "SELECT id FROM sys_token_key")).length, 1);

    const other = await emptyDatabase(t, engine);
    const outcome = await expand({ database: other, history: migrations });
    const otherKey = await keyIn(other);
    checkForm(otherKey);
    assert.notEqual(otherKey, key);
    // (S) Neither the outcome nor the journal shows it.
    const journal = await askServer(other, "SELECT * FROM sys_migration");
    assert.ok(!JSON.stringify([outcome, journal]).includes(otherKey ?? ""));
  });

  test(`${engine}: (S) of several keys, the newest that every server has read seals, and one that has ended is not given`, async (t) => {
    let database: Database | undefined;
    // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
    t.after(() => database?.close());
    const options = await emptyDatabase(t, engine);
    assert.ok((await expand({ database: options, history: await history(t) })).ok);
    const open = await openDatabase(options);
    database = open;
    const { ago, key } = {
      postgres: { ago: (seconds: number) => `clock_timestamp() - interval '${seconds} seconds'`, key: '"key"' },
      mariadb: { ago: (seconds: number) => `UTC_TIMESTAMP(3) - INTERVAL ${seconds} SECOND`, key: "`key`" },
    }[engine];
    /** Each with how long ago it was made and ended, in seconds. Their value is their name. */
    const has = (...keys: readonly [number: number, made: number, ended?: number][]) =>
      askServer(
        options,
        "DELETE FROM sys_token_key",
        ...keys.map(
          ([number, made, ended]) => `INSERT INTO sys_token_key (id, ${key}, made_at, ends_at)
            VALUES ('${idOf(number)}', 'key ${number}', ${ago(made)}, ${ended === undefined ? "NULL" : ago(ended)})`,
        ),
      );
    const year = 365 * 86_400;
    for (const isFirst of [true, false]) {
      const found = async () =>
        (await tokenKeysOf(open, isFirst)).map((one) => `${one.key}${one.canSeal ? " seals" : ""}`);
      await has([1, 0]);
      assert.deepEqual(await found(), ["key 1 seals"], "the only one seals at once");
      await has([1, year, -100], [2, 50]);
      assert.deepEqual(await found(), ["key 2", "key 1 seals"], "not every server has read the second one");
      await has([1, 20, -100], [2, 5]);
      assert.deepEqual(await found(), ["key 2", "key 1 seals"], "the first one goes on, also in its first minute");
      await has([1, year, -100], [2, 70]);
      assert.deepEqual(await found(), ["key 2 seals", "key 1 seals"]);
      await has([1, year, -100], [2, 50, -100], [3, 10]);
      assert.deepEqual(await found(), ["key 3", "key 2", "key 1 seals"]);
      await has([1, year, 1], [2, 50]);
      assert.deepEqual(await found(), ["key 2"], "one that has ended still keeps the new one from sealing at once");
      await has([1, year, 1], [2, 100, 1]);
      assert.deepEqual(await found(), []);
    }
    await has([1, year, -100], [2, 50]);
    const inSession = await open.read(idOf(9), (session) => session.tokenKeys());
    assert.deepEqual(inSession, [
      { id: idOf(2), key: "key 2", canSeal: false },
      { id: idOf(1), key: "key 1", canSeal: true },
    ]);
  });
}

const clock = { postgres: "now()", mariadb: "UTC_TIMESTAMP(3)" };
type Ids = Readonly<Record<"workspace" | "member" | "token", string | undefined>>;
const withToken = ({ workspace, member, token }: Ids, engine: Engine = "postgres") => [
  `INSERT INTO sys_member (workspace_id, id, version, edit_version, kind, state, created_at, updated_at)
   VALUES ('${workspace}', '${member}', 1, 1, 'person', 'active', ${clock[engine]}, ${clock[engine]})`,
  `INSERT INTO sys_token (workspace_id, id, version, member_id, name, scope, days, made_at, ends_at)
   VALUES ('${workspace}', '${token}', 1, '${member}', 'shop', 'read', 90, ${clock[engine]}, ${clock[engine]} + ${engine === "postgres" ? "interval '1 day'" : "INTERVAL 1 DAY"})`,
];

onceOf(test)(
  "postgres: (S) who asks is looked up in our own tables, whatever another program has left on the connection",
  async (t) => {
    let database: Database | undefined;
    t.after(() => database?.close());
    const options = await emptyDatabase(t, "postgres");
    assert.ok((await expand({ database: options, history: await history(t) })).ok);
    const [workspace, member, token, good, ended, forged] = [1, 2, 3, 4, 5, 6].map(idOf);
    const cookie = "c".repeat(43);
    const secret = (schema: string, id: string | undefined, ends: string) =>
      `INSERT INTO ${schema}.sys_token_secret (workspace_id, id, token_id, hash, first, made_at, ends_at)
     VALUES ('${workspace}', '${id}', '${token}', 'hash', 'fwt_', now(), ${ends})`;
    // With this path, all that does not name its schema is that of the other program: tables, the time, and what "later" means.
    await askServer(
      options,
      ...withToken({ workspace, member, token }),
      secret("public", good, "NULL"),
      secret("public", ended, "now() - interval '1 day'"),
      "CREATE SCHEMA other",
      ...["sys_member", "sys_token", "sys_token_secret", "sys_sign_in"].map(
        (table) => `CREATE TABLE other.${table} AS TABLE public.${table}`,
      ),
      secret("other", forged, "NULL"),
      `INSERT INTO other.sys_sign_in (hash, user_id, made_at, ends_at)
     VALUES ('${hashOf(cookie)}', '${idOf(9)}', now(), now() + interval '1 day')`,
      "CREATE FUNCTION other.now() RETURNS timestamptz LANGUAGE sql AS $$ SELECT timestamptz '2000-01-01' $$",
      "CREATE FUNCTION other.always(timestamptz, timestamptz) RETURNS boolean LANGUAGE sql AS 'SELECT true'",
      "CREATE OPERATOR other.> (LEFTARG = timestamptz, RIGHTARG = timestamptz, FUNCTION = other.always)",
      `ALTER DATABASE "${options.name}" SET search_path = other, pg_catalog, public`,
    );
    database = await openDatabase(options);
    const found = await findTokens(database, String(workspace), [good, ended, forged].map(String));
    assert.deepEqual([...found].map(([id, { counts }]) => [id, counts]).sort(), [
      [good, true],
      [ended, false],
    ]);
    assert.equal(await accountsOf(database).findSignIn(cookie), undefined);
  },
);

/** What still counts of a token, as a look alone and as a list that needs no transaction. */
const waysToAsk = {
  look: async (database: Database, workspace: string, secret: string) =>
    (await findTokens(database, workspace, [secret])).get(secret)?.counts,
  list: async (database: Database, workspace: string) => {
    const [row] = await database.read(
      workspace,
      ({ build, rows }) => {
        const all = build.selectFrom("sys_token").select(({ fn }) => fn.countAll().as("count"));
        const query = all.where("workspace_id", "=", workspace).where("stopped_at", "is", null);
        return rows(query, { count: "integer" });
      },
      { alone: "list" },
    );
    return row?.count === 1;
  },
};
for (const [engine, way] of engines.flatMap((one) =>
  (["look", "list"] as const).map((other) => [one, other] as const),
)) {
  test(`${engine}: (S) a ${way} does not count a stopped token because connections still have an old transaction open`, async (t) => {
    let database: Database | undefined;
    t.after(() => database?.close());
    const options = await emptyDatabase(t, engine);
    assert.ok((await expand({ database: options, history: await history(t) })).ok);
    const [workspace, member, token, secret] = [idOf(1), idOf(2), idOf(3), idOf(4)];
    await askServer(
      options,
      ...withToken({ workspace, member, token }, engine),
      `INSERT INTO sys_token_secret (workspace_id, id, token_id, hash, first, made_at, ends_at)
     VALUES ('${workspace}', '${secret}', '${token}', 'hash', 'fwt_', ${clock[engine]}, NULL)`,
    );
    const opened = await openDatabase({ ...options, max: 2 });
    database = opened;
    const both = Promise.withResolvers<void>();
    let begun = 0;
    const leaveOpen = () =>
      poolOf(opened).use(async (connection) => {
        await connection.query(
          engine === "postgres" ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "START TRANSACTION",
          [],
        );
        await connection.query("SELECT 1 FROM sys_token", []);
        connection.clean = async () => {}; // It would end the transaction.
        begun += 1;
        if (begun === 2) {
          both.resolve();
        }
        await both.promise;
      });
    await Promise.all([leaveOpen(), leaveOpen()]);
    await askServer(options, `UPDATE sys_token SET stopped_at = ${clock[engine]}`);
    const counts = () => waysToAsk[way](opened, workspace, secret);
    await assert.rejects(counts(), { code: "database.unavailable" });
    assert.equal(await counts(), false); // Both connections are closed.
  });
}

/**
 * How many rows of a table the server has read, whether by an index or not. It says so once every connection of the app has gone. By an
 * index that begins with the workspace, all of a workspace could be read to find one.
 */
async function rowsRead(options: DatabaseOptions, table: string): Promise<number> {
  const others = "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()";
  await until(async () => (await askServer(options, others)).length === 0, "A connection of the app is still there.");
  const read = `SELECT seq_tup_read + idx_tup_fetch AS count FROM pg_stat_user_tables WHERE relname = '${table}'`;
  return Number((await askServer(options, read))[0]?.["count"]);
}
// MariaDB plans each statement when it runs.
for (const isShared of [false, true]) {
  const connection = isShared ? "a connection that others share" : "a connection of its own";
  const title = `postgres: S-055.1 on ${connection}, a record and who asks stay quick after a table grew fast`;
  onceOf(test)(title, async (t) => {
    let database: Database | undefined;
    t.after(() => database?.close());
    const options = await emptyDatabase(t, "postgres");
    assert.ok((await expand({ database: options, history: await history(t) })).ok);
    const [workspace, member, token] = [idOf(1), idOf(2), idOf(3)];
    const tables = ["ticket", "sys_token_secret"];
    const add = (from: number, to: number) => {
      const id = `('019b0000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid FROM generate_series(${from}, ${to}) AS n`;
      return [
        `INSERT INTO ticket (workspace_id, version, edit_version, created_at, updated_at, id) SELECT '${workspace}', 1, 1, now(), now(), ${id}`,
        `INSERT INTO sys_token_secret (workspace_id, token_id, hash, first, made_at, id) SELECT '${workspace}', '${token}', 'hash', 'fwt_', now(), ${id}`,
      ];
    };
    await askServer(
      options,
      ...withToken({ workspace, member, token }),
      // Otherwise it would look at them at some moment of the test by itself.
      ...tables.map((table) => `ALTER TABLE ${table} SET (autovacuum_enabled = false)`),
      ...add(10, 14),
      ...tables.map((table) => `ANALYZE ${table}`),
    );
    const { options: through } = await proxyTo(t, options, isShared);
    const opened = await openDatabase({ ...through, max: 1 });
    database = opened;
    const askBoth = async () => {
      const record = await opened.read(
        workspace,
        ({ build, rows }) => {
          const query = build.selectFrom("ticket").select("id");
          return rows(asKept(query.where("workspace_id", "=", workspace).where("id", "=", idOf(12))), { id: "id" });
        },
        { alone: "record" },
      );
      const secrets = await findTokens(opened, workspace, [idOf(12)]);
      assert.deepEqual([record, secrets.get(idOf(12))?.counts], [[{ id: idOf(12) }], true]);
    };
    // After some of them, the server may keep one plan for all that come later.
    for (let count = 0; count < 10; count += 1) {
      await askBoth();
    }
    await askServer(options, ...add(1000, 20_999));
    if (!isShared) {
      // A second later: until then, the server may go on with the plan that it has.
      const now = performance.now.bind(performance);
      t.mock.method(performance, "now", () => now() + 1000);
    }
    for (let count = 0; count < 10; count += 1) {
      await askBoth();
    }
    await opened.close();
    for (const table of tables) {
      const count = await rowsRead(options, table);
      assert.ok(count > 0 && count < 1000, `${count} rows of ${table} were read to find one of them 20 times.`);
    }
  });
}

/** Another value for each setting that stays. With some of them, an ended token counts or a row is missing. */
const others = {
  postgres: {
    ...{ search_path: "pg_catalog", TimeZone: "Asia/Tokyo", DateStyle: "SQL, DMY", extra_float_digits: "0" },
    ...{ client_encoding: "LATIN1", lock_timeout: "1", idle_in_transaction_session_timeout: "1" },
    ...{
      plan_cache_mode: "force_generic_plan",
      statement_timeout: "0",
      default_transaction_isolation: "read committed",
    },
  },
  mariadb: {
    ...{ time_zone: "'+09:00'", foreign_key_checks: "0", sql_select_limit: "0", sql_mode: "''" },
    ...{ innodb_lock_wait_timeout: "1", idle_transaction_timeout: "1", max_statement_time: "0" },
    group_concat_max_len: "4",
    ...{ transaction_isolation: "'READ-UNCOMMITTED'", transaction_read_only: "1", autocommit: "0" },
  },
};
for (const engine of engines) {
  test(`${engine}: (S) a setting that somebody has changed on a connection is noticed, and the look is right`, async (t) => {
    assert.deepEqual(Object.keys(others[engine]), staysOf(engine));
    let database: Database | undefined;
    t.after(() => database?.close());
    const options = await emptyDatabase(t, engine);
    assert.ok((await expand({ database: options, history: await history(t) })).ok);
    const [workspace, member, token, good, ended] = [idOf(1), idOf(2), idOf(3), idOf(4), idOf(5)];
    const now = clock[engine];
    const secret = (id: string, ends: string) =>
      `INSERT INTO sys_token_secret (workspace_id, id, token_id, hash, first, made_at, ends_at)
       VALUES ('${workspace}', '${id}', '${token}', 'hash', 'fwt_', ${now}, ${ends})`;
    await askServer(
      options,
      ...withToken({ workspace, member, token }, engine),
      secret(good, "NULL"),
      secret(ended, engine === "postgres" ? "now() - interval '1 second'" : `${now} - INTERVAL 1 SECOND`),
    );
    const opened = await openDatabase({ ...options, max: 1 });
    database = opened;
    const look = async () =>
      [...(await findTokens(opened, workspace, [good, ended]))].map(([id, { counts }]) => [id, counts]).sort();
    const right = [
      [good, true],
      [ended, false],
    ];
    const numberNow = () => poolOf(opened).use(async (connection) => connection.openedAs?.());
    for (const [name, value] of Object.entries(others[engine])) {
      assert.deepEqual(await look(), right);
      const before = await numberNow();
      await poolOf(opened).use(async (connection) => {
        await connection.query(
          engine === "postgres" ? `SET ${name} = '${value.replaceAll("'", "")}'` : `SET ${name} = ${value}`,
          [],
        );
        connection.clean = async () => {}; // It would give the setting again.
      });
      assert.deepEqual(await look(), right, name);
      assert.notEqual(await numberNow(), before, `${name} was not noticed`);
    }
  });
}
