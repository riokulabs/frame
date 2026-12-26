// RFC 19: what the account of the app may do, asked as this account.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import type { Field } from "@unpublished/schema";
import { accountsOf } from "../../src/accounts/accounts.ts";
import { type DatabaseOptions, type Engine, openDatabase, openPool } from "../../src/connect/connect.ts";
import { controlTables } from "../../src/run/control.ts";
import { journalTables, onServer } from "../../src/run/journal.ts";
import { RunStopped } from "../../src/run/lease.ts";
import { emptyOldTrash } from "../../src/run/old-trash.ts";
import { rightsFor } from "../../src/run/rights.ts";
import { expand, listFits } from "../../src/run/run.ts";
import { scheduleStoreOf } from "../../src/schedules/schedules.ts";
import { type Table, tablesOf } from "../../src/tables/tables.ts";
import { mayNotWrite, openTokenKeys } from "../../src/tokens/tokens.ts";
import { DatabaseError } from "../../src/transaction/transaction.ts";
import { addLocalRow, openDirectory, writeMember } from "../../src/workspaces/workspaces.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, journalOn, namesOf, outcomeOf, type Plan } from "../support/history.ts";
import { type Kind, kinds, ownRights } from "../support/rights.ts";
import { planOf, times } from "../support/schedules.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const text = (id: string, name: string): Field => ({
  ...{ ...app(id), name, type: "string", max: 100, required: false, unique: false },
});
const ticket = realCollection(app("col_ticket"), "ticket", [text("fld_subject", "subject")]);
const team = realCollection(app("col_team"), "team", [text("fld_name", "name")]);
const [first, second]: readonly [Plan, Plan] = [
  [[ticket], {}],
  [[ticket, team], {}],
];

const secret = "only-for-this-test";
const literal = (engine: Engine, value: string) =>
  engine === "postgres" ? `'${value.replaceAll("'", "''")}'` : `'${value.replace(/['\\]/g, "$&$&")}'`;
const nameIn = (engine: Engine, user: string, host = "%") =>
  engine === "postgres" ? `"${user.replaceAll('"', '""')}"` : `${literal(engine, user)}@${literal(engine, host)}`;

/** An account that may sign in, and nothing else. It is gone after the test. */
async function account(t: TestContext, database: DatabaseOptions, start = "app", host?: string) {
  const { engine } = database;
  const user = `${start}_${randomBytes(5).toString("hex")}`;
  const name = nameIn(engine, user, host);
  await askServer(
    database,
    engine === "postgres"
      ? `CREATE ROLE ${name} LOGIN PASSWORD '${secret}'`
      : `CREATE USER ${name} IDENTIFIED BY '${secret}'`,
  );
  // By then the database of the test is gone, and the rights in it with it.
  const elsewhere = { ...database, name: engine === "postgres" ? "postgres" : "mysql" };
  t.after(() => askServer(elsewhere, `DROP ${engine === "postgres" ? "ROLE" : "USER"} ${name}`));
  return { user, name, options: { ...database, user, password: { reveal: () => secret } } };
}

/** MariaDB asks for the value of a field only after it looked at the right, and also when no record is added. */
const noDefault = 1364;
const refusedBy: ReadonlySet<unknown> = new Set(["42501", 1142, 1143, 1044, 1045, 1227, 1370]);

/** Whether the server lets this account do it. A statement that touches no record is enough for that. */
async function may(options: DatabaseOptions, statement: string): Promise<boolean> {
  try {
    await askServer(options, statement);
    return true;
  } catch (error) {
    assert.ok(error instanceof DatabaseError, String(error));
    if (error.cause?.code === noDefault) {
      return true;
    }
    if (options.engine === "mariadb" && error.code === "database.unavailable" && error.cause === undefined) {
      // Without a right in any of its tables, MariaDB does not let the account into this database. It can still sign in.
      await askServer({ ...options, name: "information_schema" }, "SELECT 1");
      return false;
    }
    assert.ok(refusedBy.has(error.cause?.code), `${statement}: ${error.cause?.code}`);
    return false;
  }
}

async function rightsOf(options: DatabaseOptions, table: string, column: string): Promise<readonly Kind[]> {
  const quote = options.engine === "postgres" ? '"' : "`";
  const [name, one] = [`${quote}${table}${quote}`, `${quote}${column}${quote}`];
  const statements: Readonly<Record<Kind, string>> = {
    SELECT: `SELECT ${one} FROM ${name} WHERE 1 = 0`,
    INSERT: `INSERT INTO ${name} (${one}) SELECT NULL FROM (SELECT 1 AS a) x WHERE 1 = 0`,
    UPDATE: `UPDATE ${name} SET ${one} = NULL WHERE 1 = 0`,
    DELETE: `DELETE FROM ${name} WHERE 1 = 0`,
  };
  const found: Kind[] = [];
  for (const kind of kinds) {
    if (await may(options, statements[kind])) {
      found.push(kind);
    }
  }
  return found;
}

/** Sees that this account may do in each table what it needs, and no more. */
async function seesRights(options: DatabaseOptions, ...collections: Parameters<typeof realModel>) {
  const built = tablesOf(options.engine, realModel(...collections));
  assert.ok(built.ok);
  await seesRightsIn(options, [...built.tables, ...journalTables(options.engine)]);
}

async function seesRightsIn(options: DatabaseOptions, tables: readonly Table[]) {
  assert.deepEqual(
    Object.fromEntries(
      await Promise.all(
        tables.map(async ({ name, columns }) => [name, await rightsOf(options, name, columns[0]?.name ?? "")]),
      ),
    ),
    Object.fromEntries(tables.map(({ name }) => [name, name.startsWith("sys_") ? ownRights[name] : kinds])),
  );
}

for (const engine of engines) {
  test(`${engine}: (S) with many companies, the account of the app makes one and lets somebody in, and it writes no key`, async (t) => {
    const closing: (() => Promise<void>)[] = [];
    // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
    t.after(() => Promise.all(closing.map((close) => close())));
    const [database, control] = [await emptyDatabase(t, engine), await emptyDatabase(t, engine)];
    const { user, options } = await account(t, database);
    const own = { ...options, name: control.name };
    const history = await historyOf(t, first);
    const run = expand({ database, controlName: control.name, app: { user }, history });
    assert.deepEqual(await outcomeOf(run), namesOf(history));
    await seesRights(options, ticket);
    await seesRightsIn(own, controlTables(engine));

    const [records, people] = [await openDatabase({ ...options, max: 1 }), await openDatabase({ ...own, max: 1 })];
    const directory = await openDirectory({ ...own, max: 1 });
    closing.push(
      directory.close,
      () => records.close(),
      () => people.close(),
    );
    assert.equal(await listFits(records, own), undefined);
    // What `workspace create` does, and then `member add` with an address.
    assert.equal(await directory.add({ id: acme, name: "acme", state: "provisioning", epoch: 1 }), "added");
    // What a server does each night with what was deleted long ago, and with the makers of old records.
    const long = `'2026-01-01 08:00:00', 'app.col_ticket', '${acme}', '${idOf(1)}'`;
    const quote = engine === "postgres" ? '"' : "`";
    await askServer(
      database,
      `INSERT INTO sys_record (workspace_id, id, collection, state) VALUES ('${acme}', '${idOf(1)}', 'app.col_ticket', 'deleted')`,
      `INSERT INTO sys_trash (at, collection, workspace_id, record, deletion, version, ${quote}values${quote}, form) VALUES (${long}, '${idOf(2)}', 2, '{}', 1)`,
      `INSERT INTO sys_trash_link (workspace_id, deletion, target, record, field, version) VALUES ('${acme}', '${idOf(2)}', '${idOf(1)}', '${idOf(3)}', 'app.fld_x', 2)`,
      `INSERT INTO sys_made (at, collection, workspace_id, record, caller, hash, form) VALUES (${long}, 'member:1', 'sha256:0', 1)`,
    );
    await emptyOldTrash(records, new AbortController().signal);
    for (const table of ["sys_trash", "sys_trash_link", "sys_made"]) {
      assert.deepEqual(await askServer(database, `SELECT 1 AS one FROM ${table}`), [], table);
    }
    // What a server does for work at fixed times. The rights in each table are just enough for it.
    const schedules = scheduleStoreOf(records);
    const plan = planOf("p1", { "ticket.sweep": "day at 08:00" });
    assert.equal(await schedules.decide(plan, 0), "not done");
    await addLocalRow(records, acme, times);
    await schedules.fill(plan, times);
    assert.equal(await schedules.decide(plan, 0), "done");
    assert.equal(await schedules.decide(planOf("p2", {}), 0), "not done");
    assert.equal(await schedules.decide(plan, 0), "not done", "Nobody of the newer one is left.");
    await askServer(
      database,
      `UPDATE sys_schedule SET ${engine === "postgres" ? '"next"' : "`next`"} = '2026-01-01 08:00:00'`,
    );
    const runs = { plan, times, roles: new Map([["ticket.sweep", "robot"]]) };
    assert.equal((await schedules.makeRuns(runs)).made, 1);
    const [made] = await askServer(database, "SELECT run FROM sys_schedule");
    const due = await schedules.begin({ workspaceId: acme, name: "ticket.sweep", id: String(made?.["run"]) });
    assert.match(String(due?.first), /^2026-01-01T/u);
    assert.equal(await schedules.removeOld(), 0);
    await directory.activate(acme);
    assert.equal((await directory.find({ name: "acme" }))?.state, "active");
    const accounts = accountsOf(people);
    const ana = await accounts.addUser("ana@example.com");
    assert.equal((await accounts.userByAddress("ana@example.com"))?.id, ana);
    const member = { id: idOf(1), user: ana, roles: ["owner"], now: "2026-12-01T10:00:00.000Z" };
    assert.deepEqual(await records.transaction(acme, (session) => writeMember(session, member)), {
      ...{ id: member.id, isNew: true },
    });

    const keys = await openTokenKeys(own, options);
    closing.push(keys.close);
    assert.equal(await keys.countTokens(), 0);
    await assert.rejects(keys.add("later"), mayNotWrite);
    assert.equal((await askServer(control, "SELECT id FROM sys_token_key")).length, 1);
  });

  const quote = engine === "postgres" ? '"' : "`";

  test(`${engine}: RFC 19 rules 52 and 53: the app may do in each table what it needs, and no more`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const { user, options } = await account(t, database);
    const other = await account(t, database, "other");
    await askServer(database, "CREATE TABLE by_hand (a int)");
    const history = await historyOf(t, first, second);
    const [one] = history.finished;
    assert.ok(one);
    assert.deepEqual(await outcomeOf(expand({ database, app: { user }, history: { finished: [one] } })), [one.name]);
    await seesRights(options, ticket);
    // A table that a later migration makes.
    assert.equal((await outcomeOf(expand({ database, app: { user }, history }))).length, 1);
    await seesRights(options, ticket, team);

    const refused = [
      "SELECT a FROM by_hand",
      `ALTER TABLE ${quote}ticket${quote} ADD COLUMN more int`,
      `CREATE INDEX more ON ${quote}ticket${quote} (id)`,
      `DROP TABLE ${quote}ticket${quote}`,
      "TRUNCATE TABLE ticket",
      "CREATE TABLE more (a int)",
    ];
    for (const statement of refused) {
      assert.equal(await may(options, statement), false, statement);
    }
    // It may have a month of the history made, and nobody else may.
    const make = (table: string, day: string) => `CALL sys_add_month(${table}, ${day})`;
    const day = engine === "postgres" ? "current_date" : "UTC_DATE()";
    assert.equal(await may(options, make("'sys_commit'", day)), true);
    assert.equal(await may(other.options, make("'sys_commit'", day)), false);
    assert.equal(await may(options, "DROP PROCEDURE sys_add_month"), false);
    assert.equal(await may(options, engine === "postgres" ? "TRUNCATE sys_commit_rest" : "TRUNCATE sys_commit"), false);
    // PostgreSQL only warns, so the other account is asked.
    await askServer(options, `GRANT SELECT ON ticket TO ${other.name}`).catch(() => {});
    assert.equal(await may(other.options, "SELECT id FROM ticket"), false);
  });

  test(`${engine}: RFC 19 rules 54 and 62: an account that is named later gets its rights, and an older one keeps them`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const [old, late] = [await account(t, database, "old"), await account(t, database, "late")];
    const history = await historyOf(t, first);
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history));
    assert.equal(await may(old.options, "SELECT id FROM ticket"), false);
    for (const { user, options } of [old, late]) {
      // The second time, nothing is missing.
      for (const _ of ["first", "second"]) {
        assert.deepEqual(await outcomeOf(expand({ database, app: { user }, history })), []);
      }
      await seesRights(options, ticket);
    }
    await seesRights(old.options, ticket);
    // One right that somebody took away comes back, and nothing else has to be given again.
    await askServer(database, `REVOKE DELETE ON ticket FROM ${late.name}`);
    assert.equal(await may(late.options, "DELETE FROM ticket WHERE 1 = 0"), false);
    await expand({ database, app: { user: late.user }, history });
    await seesRights(late.options, ticket);
  });

  test(`${engine}: RFC 19 rule 63: any name and host of an account reaches the server as it is`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, first);
    for (const start of ["o'brien", 'a"b', "a`b", "a\\", "App; --"]) {
      const { user, options } = await account(t, database, start);
      assert.ok((await expand({ database, app: { user }, history })).ok, start);
      assert.deepEqual(await rightsOf(options, "ticket", "id"), kinds, start);
    }
  });

  test(`${engine}: RFC 19 rules 55 and 63: an account that is not there, or that is everybody, stops the first run`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const other = await account(t, database, "other");
    const history = await historyOf(t, first);
    const accounts = async () =>
      (
        await askServer(
          database,
          engine === "postgres"
            ? "SELECT rolname AS name FROM pg_roles ORDER BY 1"
            : "SELECT CONCAT(user, '@', host) AS name FROM mysql.global_priv ORDER BY 1",
        )
      ).map(({ name }) => name);
    const mine = async () => (await accounts()).filter((name) => /^(nobody|other|public|)(@|_|$)/i.test(String(name)));
    const before = await mine();

    for (const user of ["", "public", "PUBLIC", "Public"]) {
      assert.deepEqual(await outcomeOf(expand({ database, app: { user }, history })), ["migration.not_allowed"], user);
      assert.deepEqual(await tablesOnServer(database), {}, "it began");
    }
    const elsewhere = { user: other.user, host: "203.0.113.7" };
    const missing = engine === "postgres" ? [{ user: "nobody_x" }] : [{ user: "nobody_x" }, elsewhere];
    for (const wrong of missing) {
      assert.deepEqual(await outcomeOf(expand({ database, app: wrong, history })), ["migration.not_allowed"]);
      const made = Object.keys(await tablesOnServer(database)).sort();
      assert.deepEqual(made, ["sys_migration", "sys_migration_lease", "sys_process"]);
      assert.deepEqual(await journalOn(database), []);
    }
    assert.deepEqual(await mine(), before);
    // The corrected name goes on from there.
    assert.ok((await expand({ database, app: { user: other.user }, history })).ok);
    await seesRights(other.options, ticket);
  });

  test(`${engine}: RFC 19 rule 55: a name that is only like another one gives that one nothing`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, first);
    const small = await account(t, database, "like");
    assert.ok((await expand({ database, app: { user: small.user }, history })).ok);
    const wrong = small.user.replace("like", "LIKE");
    assert.deepEqual(await outcomeOf(expand({ database, app: { user: wrong }, history })), ["migration.not_allowed"]);
    if (engine === "postgres") {
      // PostgreSQL cuts a name after 63 bytes.
      const long = await account(t, database, "l".repeat(52));
      assert.equal(long.user.length, 63);
      const longer = { user: `${long.user}er` };
      assert.deepEqual(await outcomeOf(expand({ database, app: longer, history })), ["migration.not_allowed"]);
      assert.equal(await may(long.options, "SELECT id FROM ticket"), false);
    }
  });
}

test("postgres: RFC 19 rule 55: a right that the server only warns about counts as not given", {
  skip: engines[0] !== "postgres",
}, async (t) => {
  const database = await emptyDatabase(t, "postgres");
  const [weak, other] = [await account(t, database, "weak"), await account(t, database, "other")];
  await askServer(database, "CREATE TABLE ticket (id int)", `GRANT SELECT ON ticket TO ${weak.name} WITH GRANT OPTION`);
  const pool = await openPool({ ...weak.options, max: 1 });
  try {
    const give = rightsFor("postgres", { user: other.user });
    await assert.rejects(
      onServer(pool, "postgres", (query) => give(query, ["ticket"])),
      (error) => {
        assert.ok(error instanceof RunStopped);
        assert.deepEqual(
          [error.problem.code, error.problem.where],
          ["migration.not_allowed", [{ place: "table ticket" }]],
        );
        return true;
      },
    );
  } finally {
    await pool.close();
  }
});
