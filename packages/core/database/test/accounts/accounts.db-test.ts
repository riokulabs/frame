// The functions for users, links and sign-ins on both servers (RFC 45).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Accounts, accountsOf } from "../../src/accounts/accounts.ts";
import { type Database, type Engine, openDatabase, openPool, type Pool, poolOf } from "../../src/connect/connect.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const ana = "ana@example.com";
const signUp = (address: string) => ({ kind: "sign-up", address }) as const;
const newPassword = (address: string) => ({ kind: "new-password", address }) as const;
/** As long as a real one, 43 characters. */
const secretOf = (name: string) => name.padEnd(43, "x");
const [one, two] = [secretOf("one"), secretOf("two")];
const tables = ["sys_user", "sys_user_password", "sys_link", "sys_sign_in"];
const noUser = { code: "database.reference" };

const userIn = async (accounts: Pick<Accounts, "findSignIn">, secret: string) =>
  (await accounts.findSignIn(secret))?.user;

/** `accounts` and `others` are two servers of one app, each with connections of its own. */
async function prepare(t: TestContext, engine: Engine) {
  const opened: (Database | Pool)[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(opened.map((one) => one.close(AbortSignal.timeout(2000)))));
  const options = await emptyDatabase(t, engine);
  const pool = await openPool({ ...options, max: 1 });
  opened.push(pool);
  const ask = (text: string) => pool.use(async ({ query }) => (await query(text, [])).rows.map((row) => ({ ...row })));
  const built = tablesOf(engine, modelOf());
  assert.ok(built.ok);
  for (const statement of createStatements(engine, built.tables)) {
    await ask(statement);
  }
  const open = async (): Promise<Accounts & Pick<Database, "close"> & { pool: ReturnType<typeof poolOf> }> => {
    const database = await openDatabase({ ...options, max: 2 });
    opened.push(database);
    return { ...accountsOf(database), close: database.close, pool: poolOf(database) };
  };
  const now = engine === "postgres" ? "now()" : "UTC_TIMESTAMP(3)";
  const later = (seconds: number) =>
    engine === "postgres" ? `now() + interval '${seconds} seconds'` : `${now} + INTERVAL ${seconds} SECOND`;
  /** How many hours are left, by the time of the database. */
  const hoursLeft = async (table: string) => {
    const seconds =
      engine === "postgres" ? "EXTRACT(EPOCH FROM ends_at - now())" : `TIMESTAMPDIFF(SECOND, ${now}, ends_at)`;
    return (await ask(`SELECT ${seconds} AS s FROM ${table}`)).map(({ s }) => Math.round(Number(s) / 3600));
  };
  const count = async (table: string) => (await ask(`SELECT * FROM ${table}`)).length;
  const end = (table: string, seconds: number) => ask(`UPDATE ${table} SET ends_at = ${later(seconds)}`);
  const signedInBefore = (seconds: number) => ask(`UPDATE sys_sign_in SET made_at = ${later(-seconds)}`);
  return { ask, count, end, signedInBefore, hoursLeft, accounts: await open(), others: await open() };
}

for (const engine of engines) {
  test(`${engine}: RFC 45 rules 8 and 10: only the newest link counts, and only once`, async (t) => {
    const { accounts, others } = await prepare(t, engine);
    await accounts.putLink(signUp(ana), one);
    await accounts.putLink(signUp("ben@example.com"), secretOf("ben"));
    await others.putLink(signUp(ana), two);
    assert.equal(await accounts.findLink(one), undefined);
    assert.equal(await accounts.useLink(one), undefined);
    // Looking changes nothing.
    assert.deepEqual(await accounts.findLink(two), { kind: "sign-up", address: ana });
    assert.deepEqual(await accounts.useLink(two), { kind: "sign-up", address: ana });
    assert.equal(await others.findLink(two), undefined);
    assert.equal(await others.useLink(two), undefined);
    assert.deepEqual(await accounts.findLink(secretOf("ben")), { kind: "sign-up", address: "ben@example.com" });
  });

  test(`${engine}: RFC 45: of two at the same moment on two servers, one works, 100 times`, async (t) => {
    const { accounts, others } = await prepare(t, engine);
    for (let round = 0; round < 100; round += 1) {
      const address = `ana${round}@example.com`;
      const [first, second] = [secretOf(`first${round}`), secretOf(`second${round}`)];
      await Promise.all([accounts.putLink(signUp(address), first), others.putLink(signUp(address), second)]);
      const found = await Promise.all([accounts.findLink(first), others.findLink(second)]);
      assert.equal(found.filter(Boolean).length, 1, `two links, round ${round}`);
      const good = found[0] === undefined ? second : first;
      const used = await Promise.all([accounts.useLink(good), others.useLink(good)]);
      assert.deepEqual(used.filter(Boolean), [{ kind: "sign-up", address }], `one link twice, round ${round}`);
    }
    const added = await Promise.allSettled([accounts.addUser(ana), others.addUser(ana)]);
    assert.deepEqual(added.map(({ status }) => status).toSorted(), ["fulfilled", "rejected"]);
  });

  test(`${engine}: RFC 45 rules 9, 27 and 29, RFC 66 rule 1: the time of the database ends a link, a sign-in and its proof`, async (t) => {
    const { accounts, end, signedInBefore, hoursLeft } = await prepare(t, engine);
    // The clock of this process is 40 days ahead, and nothing looks at it.
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 40 * 24 * 3600 * 1000 });
    const user = await accounts.addUser(ana);
    await accounts.putLink(signUp(ana), one);
    await accounts.addSignIn(user, two);
    assert.deepEqual([await hoursLeft("sys_link"), await hoursLeft("sys_sign_in")], [[168], [720]]);
    for (const [seconds, proven] of [
      [0, true],
      [590, true],
      [610, false],
    ] as const) {
      await signedInBefore(seconds);
      assert.deepEqual(await accounts.findSignIn(two), { user, proven }, `${seconds} seconds ago`);
    }
    await end("sys_link", 3600);
    await end("sys_sign_in", 3600);
    assert.equal((await accounts.findLink(one))?.address, ana);
    assert.equal(await userIn(accounts, two), user);
    assert.deepEqual(await hoursLeft("sys_sign_in"), [1], "using it does not move its end");
    await end("sys_link", -1);
    await end("sys_sign_in", -1);
    await accounts.addSignIn(user, secretOf("four"));
    const alone = await accounts.findSignIn(secretOf("four"));
    assert.deepEqual(await accounts.findSignIns([two, secretOf("four"), two]), [undefined, alone, undefined]);
    assert.equal(await accounts.findLink(one), undefined);
    assert.equal(await accounts.useLink(one), undefined);
    assert.equal(await userIn(accounts, two), undefined);
    // Asking again gives a whole week, and not what was left.
    await accounts.putLink(signUp(ana), secretOf("three"));
    assert.deepEqual(await hoursLeft("sys_link"), [168]);
  });

  test(`${engine}: RFC 51 rule 16: a link for a new password counts for an hour, beside one to sign up`, async (t) => {
    const { accounts, ask, end } = await prepare(t, engine);
    await accounts.putLink(newPassword(ana), one);
    await accounts.putLink(signUp(ana), two);
    const seconds =
      engine === "postgres"
        ? "EXTRACT(EPOCH FROM ends_at - now())"
        : "TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(3), ends_at)";
    const left = (await ask(`SELECT ${seconds} AS s FROM sys_link ORDER BY kind`)).map(({ s }) => Number(s));
    assert.deepEqual(
      left.map((s) => Math.round(s / 60)),
      [60, 168 * 60],
    );
    assert.deepEqual(await accounts.findLink(one), newPassword(ana));
    assert.deepEqual(await accounts.useLink(one), newPassword(ana));
    assert.deepEqual(await accounts.findLink(two), signUp(ana));
    await accounts.putLink(newPassword(ana), one);
    await end("sys_link", -1);
    assert.deepEqual([await accounts.findLink(one), await accounts.useLink(one)], [undefined, undefined]);
  });

  test(`${engine}: RFC 51 rules 17 and 18: all sign-ins of one user go, and a locked hash stays as it is`, async (t) => {
    const { accounts, others } = await prepare(t, engine);
    const [first, second] = [await accounts.addUser(ana), await accounts.addUser("ben@example.com")];
    await accounts.addSignIn(first, one);
    await accounts.addSignIn(first, two);
    await accounts.addSignIn(second, secretOf("ben"));
    await accounts.removeSignInsOf(first);
    assert.deepEqual(await Promise.all([one, two, secretOf("ben")].map((secret) => userIn(accounts, secret))), [
      undefined,
      undefined,
      second,
    ]);

    await accounts.setPassword(first, "old");
    let replaced: Promise<void> | undefined;
    await accounts.transaction(async (rows) => {
      assert.equal(await rows.lockPassword(second), undefined);
      assert.equal(await rows.lockPassword(first), "old");
      let isDone = false;
      replaced = others.setPassword(first, "new").then(() => {
        isDone = true;
      });
      // Long enough for a statement that waits for nobody. A lock that is missing shows here, and never by chance.
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(isDone, false, "Somebody changed a hash that was locked.");
    });
    await replaced;
    assert.equal((await accounts.userByAddress(ana))?.passwordHash, "new");
  });

  test(`${engine}: RFC 45 rules 20 and 28: a sign-in belongs to one user, until it is closed on any server`, async (t) => {
    const { accounts, others } = await prepare(t, engine);
    const [first, second] = [await accounts.addUser(ana), await accounts.addUser("ben@example.com")];
    await accounts.addSignIn(first, one);
    await accounts.addSignIn(second, two);
    for (let round = 0; round < 100; round += 1) {
      assert.deepEqual(await Promise.all([userIn(accounts, one), userIn(accounts, two)]), [first, second]);
    }
    let uses = 0;
    others.pool.checkBeforeUse(() => {
      uses += 1;
      return undefined;
    });
    const each = async () => (await accounts.findSignIns([two, "n".repeat(43), one, two])).map((found) => found?.user);
    assert.deepEqual(await each(), [second, undefined, first, second]);
    await others.removeSignIn(one);
    assert.deepEqual(await each(), [second, undefined, undefined, second]);
    assert.equal(uses, 1);
    // Signed out again, and with a secret that nobody has: no error. It asks twice, and no third time.
    await others.removeSignIn(one);
    await others.removeSignIn("n".repeat(43));
    assert.equal(uses, 5);
    assert.deepEqual([await userIn(accounts, one), await userIn(accounts, two)], [undefined, second]);
    await assert.rejects(accounts.addSignIn("019b0000-0000-7000-8000-000000000009", one), noUser);
  });

  test(`${engine}: RFC 45 rules 7 and 26: the tables have only hashes, and a hash opens nothing`, async (t) => {
    const { accounts, ask } = await prepare(t, engine);
    const user = await accounts.addUser(ana);
    await accounts.setPassword(user, "scrypt");
    await accounts.putLink(signUp(ana), one);
    await accounts.addSignIn(user, two);
    const all = JSON.stringify(await Promise.all(tables.map((name) => ask(`SELECT * FROM ${name}`))));
    assert.deepEqual([all.includes(ana), all.includes(one), all.includes(two)], [true, false, false]);
    const [link] = await ask("SELECT hash FROM sys_link");
    const [signIn] = await ask("SELECT hash FROM sys_sign_in");
    for (const hash of [String(link?.hash), String(signIn?.hash)]) {
      assert.match(hash, /^sha256:[0-9a-f]{64}$/);
      assert.equal(await accounts.findLink(hash), undefined);
      assert.equal(await accounts.useLink(hash), undefined);
      assert.equal(await userIn(accounts, hash), undefined);
    }
    // A short one could be guessed from its hash.
    await assert.rejects(accounts.putLink(signUp(ana), "x".repeat(31)), TypeError);
    await assert.rejects(accounts.addSignIn(user, "x".repeat(31)), TypeError);
  });
}
