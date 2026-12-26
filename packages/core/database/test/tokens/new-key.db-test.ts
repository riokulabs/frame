// Another key for the seals of tokens, on a real server: when it seals, and when the older ones end.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type Engine, openDatabase } from "../../src/connect/connect.ts";
import { expand } from "../../src/run/run.ts";
import { mayNotWrite, openTokenKeys, tokenKeysOf } from "../../src/tokens/tokens.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf } from "../support/history.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const day = 86_400_000;

async function open(t: TestContext, engine: Engine) {
  const closing: (() => Promise<void>)[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(closing.map((close) => close())));
  const options = await emptyDatabase(t, engine);
  const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
  assert.ok((await expand({ database: options, history })).ok);
  const keys = await openTokenKeys(options);
  closing.push(keys.close);
  const database = await openDatabase({ ...options, max: 1 });
  closing.push(() => database.close());
  /** By their IDs, the newest first, with a mark for the one that seals. */
  const counting = async () =>
    (await tokenKeysOf(database, true)).map(({ id, canSeal }) => (canSeal ? `${id} seals` : id));
  const ends = async () =>
    (await askServer(options, "SELECT id, ends_at FROM sys_token_key ORDER BY made_at, id")).map((row) => ({
      id: String(row["id"]),
      endsAt: row["ends_at"] === null ? undefined : String(row["ends_at"]),
    }));
  return { options, keys, counting, ends };
}

for (const engine of engines) {
  test(`${engine}: (S) a new key seals after a minute, the old one goes on for 373 days, and no later key moves that end`, async (t) => {
    const { keys, counting, ends } = await open(t, engine);
    const [first = assert.fail("no first key")] = await ends();
    const before = Date.now();
    const second = (await keys.add("later")) ?? assert.fail("no second key");
    const near = (time: string, wanted: number) => assert.ok(Math.abs(Date.parse(time) - wanted) < 10_000, time);
    near(second.sealsAt, before + 60_000);
    near(second.oldEndsAt, before + 373 * day);
    assert.deepEqual(await counting(), [second.id, `${first.id} seals`]);
    const [{ endsAt } = assert.fail()] = await ends();

    // Two at the same moment, right after it: the first key still ends when it was told to, and only one has no end.
    const both = await Promise.all([keys.add("later"), keys.add("later")]);
    const now = await ends();
    assert.equal(now.length, 4);
    assert.deepEqual(now[0], { id: first.id, endsAt });
    assert.deepEqual(
      now.filter((one) => one.endsAt === undefined).map(({ id }) => both.some((made) => made?.id === id)),
      [true],
    );
    assert.equal((await counting()).at(-1), `${first.id} seals`);
  });

  test(`${engine}: (S) the older keys can end at once, and it is known before how many tokens that stops`, async (t) => {
    const { options, keys, counting, ends } = await open(t, engine);
    const [past, future] = ["'2020-01-01 00:00:00'", "'2090-01-01 00:00:00'"];
    /** `secrets` are the ends of its secrets, and `NULL` is one that ends with its token. */
    const token = (number: number, workspace: string, endsAt: string, stoppedAt: string, ...secrets: string[]) => [
      `INSERT INTO sys_token (workspace_id, id, version, member_id, name, scope, days, made_at, ends_at, stopped_at)
        VALUES ('${workspace}', '${idOf(number)}', 1, '${idOf(1)}', 'shop', 'read', 90, ${past}, ${endsAt}, ${stoppedAt})`,
      ...secrets.map(
        (end, index) => `INSERT INTO sys_token_secret (workspace_id, id, token_id, hash, first, made_at, ends_at)
        VALUES ('${workspace}', '${idOf(100 * number + index)}', '${idOf(number)}', 'sha256:1', 'fwt_', ${past}, ${end})`,
      ),
    ];
    const names = "workspace_id, id, version, edit_version, kind, state, created_at, updated_at";
    await askServer(
      options,
      ...[acme, birch].map(
        (company) =>
          `INSERT INTO sys_member (${names}) VALUES ('${company}', '${idOf(1)}', 1, 1, 'person', 'active', ${past}, ${past})`,
      ),
      ...token(11, acme, future, "NULL", "NULL"),
      ...token(12, acme, future, "NULL", "NULL", future), // Replaced, and both count.
      ...token(13, birch, future, "NULL", "NULL"),
      ...token(14, acme, past, "NULL", "NULL"),
      ...token(15, acme, future, past, "NULL"),
      ...token(16, acme, future, "NULL", past),
    );
    assert.equal(await keys.countTokens(), 3);
    await keys.add("later");
    const made = (await keys.add("now")) ?? assert.fail("no key");
    assert.deepEqual(await counting(), [made.id], "it counts, and does not seal yet");
    assert.equal(await keys.countTokens(), 0, "all of them have stopped already");
    // One that is made two minutes later, with the new key, is the only one that a second leak would stop.
    const later =
      engine === "postgres" ? "clock_timestamp() + interval '2 minutes'" : "UTC_TIMESTAMP(3) + INTERVAL 2 MINUTE";
    await askServer(
      options,
      ...token(17, birch, future, "NULL", "NULL"),
      `UPDATE sys_token_secret SET made_at = ${later} WHERE token_id = '${idOf(17)}'`,
    );
    assert.equal(await keys.countTokens(), 1);
    assert.ok(Math.abs(Date.parse(made.oldEndsAt) - Date.now()) < 10_000, made.oldEndsAt);
    assert.equal((await ends()).filter(({ endsAt }) => endsAt === undefined).length, 1);
  });

  test(`${engine}: (S) the account of the app makes no key, and a database without one gets none this way`, async (t) => {
    const { options, keys, ends } = await open(t, engine);
    const user = `app_${randomBytes(4).toString("hex")}`;
    const secret = options.password?.reveal() ?? "";
    const isPostgres = engine === "postgres";
    await askServer(
      options,
      isPostgres ? `CREATE ROLE ${user} LOGIN PASSWORD '${secret}'` : `CREATE USER ${user} IDENTIFIED BY '${secret}'`,
      `GRANT SELECT ON sys_token_key TO ${user}`,
    );
    try {
      const own = await openTokenKeys({ ...options, user });
      for (const oldEnds of ["later", "now"] as const) {
        await assert.rejects(own.add(oldEnds), mayNotWrite);
      }
      await own.close();
    } finally {
      await askServer(
        options,
        ...(isPostgres ? [`DROP OWNED BY ${user}`, `DROP ROLE ${user}`] : [`DROP USER ${user}`]),
      );
    }
    assert.equal((await ends()).length, 1);
    await askServer(options, "DELETE FROM sys_token_key");
    assert.equal(await keys.add("later"), undefined);
    assert.deepEqual(await ends(), []);
  });
}
