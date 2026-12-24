// RFC 20 rules 47 and 48: whether the account of the app may do more than an app needs, asked as this account.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type DatabaseOptions, type Engine, openDatabase } from "../src/connect/connect.ts";
import { accountProblem } from "../src/database-account.ts";
import { emptyDatabase, engines } from "./support/empty-database.ts";
import { askServer } from "./support/tables-on-server.ts";

const secret = "only-for-this-test";
const problem = {
  code: "database.account_too_strong",
  message: "The account of the app may change tables, or do things outside its database.",
  where: [{ place: 'settings["core"]["databaseUser"]' }],
  fix: "Use an account that may only read, add, change and delete records in the tables of the app.",
};

interface Case {
  readonly name: string;
  readonly isTooStrong: boolean;
  /** What the account gets beside the rights of an ordinary one. `role` is a role that it is a member of. */
  readonly more: (account: string, role: string, database: string) => readonly string[];
}

const cases: Readonly<Record<Engine, readonly Case[]>> = {
  postgres: [
    { name: "ordinary", isTooStrong: false, more: () => [] },
    {
      name: "owns a table",
      isTooStrong: true,
      more: (account) => ["CREATE TABLE own (id int)", `ALTER TABLE own OWNER TO ${account}`],
    },
    {
      name: "owns a table through a role",
      isTooStrong: true,
      more: (_, role) => ["CREATE TABLE shared (id int)", `ALTER TABLE shared OWNER TO ${role}`],
    },
    {
      name: "may only create",
      isTooStrong: true,
      more: (account) => [`GRANT CREATE ON SCHEMA public TO ${account}`],
    },
    { name: "superuser", isTooStrong: true, more: (account) => [`ALTER ROLE ${account} SUPERUSER`] },
    {
      name: "reads files, through a role",
      isTooStrong: true,
      more: (_, role) => [`GRANT pg_read_server_files TO ${role}`],
    },
    { name: "writes files", isTooStrong: true, more: (account) => [`GRANT pg_write_server_files TO ${account}`] },
    { name: "runs programs", isTooStrong: true, more: (account) => [`GRANT pg_execute_server_program TO ${account}`] },
    // It takes one statement, SET ROLE, to be one.
    { name: "superuser through a role", isTooStrong: true, more: (_, role) => [`ALTER ROLE ${role} SUPERUSER`] },
  ],
  mariadb: [
    { name: "ordinary", isTooStrong: false, more: () => [] },
    { name: "ALTER for a table", isTooStrong: true, more: (account) => [`GRANT ALTER ON ticket TO ${account}`] },
    { name: "CREATE for everything", isTooStrong: true, more: (account) => [`GRANT CREATE ON *.* TO ${account}`] },
    {
      name: "DROP for the database",
      isTooStrong: true,
      more: (account, _, database) => [`GRANT DROP ON ${database}.* TO ${account}`],
    },
    {
      name: "all for the database, named by a pattern",
      isTooStrong: true,
      more: (account, _, database) => [
        `GRANT ALL ON \`${database.replace("_", "\\_").slice(0, -1)}%\`.* TO ${account}`,
      ],
    },
    {
      name: "all for another database",
      isTooStrong: false,
      more: (account, _, database) => [`GRANT ALL ON ${database}_other.* TO ${account}`],
    },
    { name: "SUPER", isTooStrong: true, more: (account) => [`GRANT SUPER ON *.* TO ${account}`] },
    { name: "FILE", isTooStrong: true, more: (account) => [`GRANT FILE ON *.* TO ${account}`] },
    // It is let see the rights of the administrator, and these are not its own.
    { name: "sees other accounts", isTooStrong: false, more: (account) => [`GRANT SELECT ON mysql.* TO ${account}`] },
  ],
};

async function accountFor(t: TestContext, database: DatabaseOptions, { more }: Case): Promise<DatabaseOptions> {
  const { engine } = database;
  const user = `app_${randomBytes(5).toString("hex")}`;
  const [account, role] = [engine === "postgres" ? user : `'${user}'@'%'`, `${user}_role`];
  await askServer(
    database,
    engine === "postgres"
      ? `CREATE ROLE ${account} LOGIN PASSWORD '${secret}'`
      : `CREATE USER ${account} IDENTIFIED BY '${secret}'`,
    `CREATE ROLE ${role}`,
    `GRANT ${role} TO ${account}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ticket TO ${account}`,
  );
  // By then the database of the test is gone, and what they own in it.
  const elsewhere = { ...database, name: engine === "postgres" ? "postgres" : "mysql" };
  const drop = engine === "postgres" ? "DROP ROLE" : "DROP USER";
  t.after(() => askServer(elsewhere, `${drop} ${account}`, `DROP ROLE ${role}`));
  await askServer(database, ...more(account, role, database.name));
  return { ...database, user, password: { reveal: () => secret } };
}

for (const engine of engines) {
  for (const one of cases[engine]) {
    test(`${engine}: RFC 20 rule 47: an account is judged by its rights: ${one.name}`, async (t) => {
      const options = await emptyDatabase(t, engine);
      await askServer(options, "CREATE TABLE ticket (id int)");
      const database = await openDatabase(await accountFor(t, options, one));
      try {
        assert.deepEqual(await accountProblem(database), one.isTooStrong ? problem : undefined);
      } finally {
        await database.close();
      }
    });
  }

  test(`${engine}: RFC 20 rule 48: when the question fails, there is no problem`, async (t) => {
    // The administrator, so an answer would be a problem.
    const database = await openDatabase(await emptyDatabase(t, engine));
    const before = await accountProblem(database).finally(() => database.close());
    assert.deepEqual(before, problem);
    assert.equal(await accountProblem(database), undefined);
  });
}
