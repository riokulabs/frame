import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import { type DatabaseOptions, openPool } from "../src/connect/connect.ts";
import { isEmptyDatabase, makeTestDatabase, removeOldTestDatabases } from "../src/test-database.ts";
import { emptyDatabase, engines } from "./support/empty-database.ts";

type Name = DatabaseOptions["engine"];

async function send(options: DatabaseOptions, ...texts: string[]) {
  const pool = await openPool({ ...options, max: 1 });
  try {
    return await pool.use(async ({ query }) => {
      let rows: readonly Readonly<Record<string, unknown>>[] = [];
      for (const text of texts) {
        ({ rows } = await query(text, []));
      }
      return rows;
    });
  } finally {
    await pool.close();
  }
}

const quoted = (engine: Name, name: string) => (engine === "postgres" ? `"${name}"` : `\`${name}\``);

/** By the clock of the server. */
const before = (engine: Name, minutes: number) =>
  engine === "postgres" ? `now() - interval '${minutes} minutes'` : `UTC_TIMESTAMP(3) - INTERVAL ${minutes} MINUTE`;

const namesOn = async (setup: DatabaseOptions) => {
  const from = { postgres: "SELECT datname AS name FROM pg_database", mariadb: "SHOW DATABASES" };
  const rows = await send(setup, from[setup.engine]);
  return rows.map((row) => String(Object.values(row)[0])).filter((name) => name.includes("check"));
};

/** An empty database. What a test makes beside it is removed after the test, and not by the code under test. */
async function prepare(t: TestContext, engine: Name) {
  const names: string[] = [];
  const setup: DatabaseOptions = await emptyDatabase(t, engine);
  t.after(async () => {
    // The setup is gone already, so another database has to be asked.
    const main = { ...setup, name: { postgres: "postgres", mariadb: "mysql" }[engine] };
    await send(main, ...names.map((name) => `DROP DATABASE IF EXISTS ${quoted(engine, name)}`));
  });
  /** As a killed run leaves it, so many minutes later. */
  const killed = async (minutes: number) => {
    const { name } = await makeTestDatabase(setup);
    names.push(name);
    await send({ ...setup, name }, `UPDATE sys_test SET made_at = ${before(engine, minutes)}`);
    return name;
  };
  const strange = async (name: string, ...texts: string[]) => {
    names.push(name);
    await send(setup, `CREATE DATABASE ${quoted(engine, name)}`);
    await send({ ...setup, name }, ...texts);
    return name;
  };
  return { setup, killed, strange };
}

const hour = 60;
const table = "CREATE TABLE sys_test (made_at timestamp NULL)";

for (const engine of engines) {
  test(`${engine}: S-053.3, RFC 33 rule 3: a database with a table, a view or a routine is not empty`, async (t) => {
    const setup = await emptyDatabase(t, engine);
    assert.equal(await isEmptyDatabase(setup), true);
    const things: (readonly [make: string, remove: string])[] = [
      ["CREATE TABLE one (id int)", "DROP TABLE one"],
      ["CREATE VIEW one AS SELECT 1 AS id", "DROP VIEW one"],
      ["CREATE SEQUENCE one", "DROP SEQUENCE one"],
      ...(engine === "postgres"
        ? ([
            ["CREATE FUNCTION one() RETURNS int LANGUAGE sql AS 'SELECT 1'", "DROP FUNCTION one"],
            ["CREATE SCHEMA other CREATE TABLE one (id int)", "DROP TABLE other.one"], // Leaves an empty schema.
          ] as const)
        : ([
            ["CREATE FUNCTION one() RETURNS int RETURN 1", "DROP FUNCTION one"],
            ["CREATE PROCEDURE one() SELECT 1", "DROP PROCEDURE one"],
          ] as const)),
    ];
    for (const [make, remove] of things) {
      await send(setup, make);
      assert.equal(await isEmptyDatabase(setup), false, make);
      await send(setup, remove);
      // It also shows that the look itself wrote nothing.
      assert.equal(await isEmptyDatabase(setup), true, remove);
    }
  });

  test(`${engine}: (S) S-053.3, RFC 33 rule 5: only what a killed run left a day ago is removed`, async (t) => {
    const { setup, killed, strange } = await prepare(t, engine);
    const old = [await killed(25 * hour), await killed(24 * hour + 1)];
    const mark = (minutes: number) => `INSERT INTO sys_test VALUES (${before(engine, minutes)})`;
    const oldMark = [table, mark(30 * hour)];
    const others = [
      ...[await killed(1 * hour), await killed(23 * hour), await killed(24 * hour - 1), await killed(-48 * hour)],
      // Without a mark, or with one that says nothing.
      await strange("check_00000000000000a1"),
      await strange("check_00000000000000a2", table),
      await strange("check_00000000000000a3", "CREATE TABLE sys_test (id int)", "INSERT INTO sys_test VALUES (1)"),
      await strange("check_00000000000000a4", ...oldMark, mark(30 * hour)),
      // Old, but with another name than a run gives.
      await strange("check_0123456789abcdef_prod", ...oldMark),
      await strange("check_0123456789abcdeF", ...oldMark),
      await strange("check_0123456789abcde", ...oldMark),
      await strange("check_0123456789abcdef0", ...oldMark),
      await strange("check_0123456789abcdeg", ...oldMark),
      await strange("my_check_0123456789abcdef", ...oldMark),
    ];
    assert.deepEqual((await namesOn(setup)).toSorted(), [...old, ...others].toSorted());
    await removeOldTestDatabases(setup);
    assert.deepEqual((await namesOn(setup)).toSorted(), others.toSorted());
    assert.equal(await isEmptyDatabase(setup), true);
  });

  test(`${engine}: (S) RFC 33 rule 5: the database of the setup stays, whatever its name and age`, async (t) => {
    const { setup, killed } = await prepare(t, engine);
    const [own, other] = [await killed(25 * hour), await killed(25 * hour)];
    await removeOldTestDatabases({ ...setup, name: own });
    assert.deepEqual([(await namesOn(setup)).includes(own), (await namesOn(setup)).includes(other)], [true, false]);
  });

  test(`${engine}: RFC 33 rule 5: two runs clean up at the same moment, and both go on`, async (t) => {
    const { setup, killed } = await prepare(t, engine);
    await Promise.all(Array.from({ length: 6 }, () => killed(25 * hour)));
    await Promise.all([removeOldTestDatabases(setup), removeOldTestDatabases(setup)]);
    assert.deepEqual(await namesOn(setup), []);
  });

  test(`${engine}: RFC 33 rule 5: somebody who holds an old database does not stop the others`, async (t) => {
    const { setup, killed } = await prepare(t, engine);
    const names = [await killed(25 * hour), await killed(25 * hour), await killed(25 * hour)];
    // The one in the middle, however the server sorts them.
    const held = names.toSorted()[1] ?? "";
    const pool = await openPool({ ...setup, name: held, max: 1 });
    const lock = {
      postgres: ["BEGIN", "LOCK TABLE sys_test IN ACCESS EXCLUSIVE MODE"],
      mariadb: ["LOCK TABLES sys_test WRITE"],
    };
    await pool.use(async ({ query }) => {
      for (const text of lock[engine]) {
        await query(text, []);
      }
      const began = performance.now();
      await removeOldTestDatabases(setup);
      assert.ok(performance.now() - began < 10_000);
      assert.deepEqual(
        (await namesOn(setup)).filter((name) => name !== held),
        [],
      );
      const { name, remove } = await makeTestDatabase(setup);
      assert.ok((await namesOn(setup)).includes(name));
      await remove();
    });
    await pool.close(AbortSignal.timeout(2000));
  });

  test(`${engine}: (S) RFC 33 rule 5: an account that may not make a database is told so, without its password`, async (t) => {
    const setup = await emptyDatabase(t, engine);
    const [user, password] = [`check_${randomBytes(4).toString("hex")}`, randomBytes(12).toString("hex")];
    const accounts = {
      postgres: [`CREATE ROLE ${user} LOGIN PASSWORD '${password}'`],
      mariadb: [`CREATE USER ${user} IDENTIFIED BY '${password}'`, `GRANT ALL ON ${setup.name}.* TO ${user}`],
    };
    await send(setup, ...accounts[engine]);
    try {
      const error = await makeTestDatabase({ ...setup, user, password: { reveal: () => password } }).then(
        () => assert.fail("It was made."),
        (reason) => reason,
      );
      assert.deepEqual(
        [error.code, error.message],
        ["database.failed", "This account may not create a database. Give it this right, or name another account."],
      );
      assert.equal(inspect(error).includes(password), false);
    } finally {
      await send(setup, `DROP ${engine === "postgres" ? "ROLE" : "USER"} ${user}`);
    }
  });

  test(`${engine}: (S) RFC 33 rule 2: a server of another kind is refused, without the password`, async (t) => {
    const setup = await emptyDatabase(t, engine);
    const other = { ...setup, engine: engine === "postgres" ? "mariadb" : "postgres" } as const;
    const refusals = await Promise.allSettled([isEmptyDatabase(other), removeOldTestDatabases(other)]);
    for (const refusal of refusals) {
      assert.ok(refusal.status === "rejected");
      assert.equal(refusal.reason.code, "database.unavailable");
      assert.equal(inspect(refusal.reason).includes(String(setup.password?.reveal())), false);
    }
  });
}
