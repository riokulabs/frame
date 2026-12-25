import assert from "node:assert/strict";
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import { type DatabaseOptions, openDatabase, openPool } from "../src/connect/connect.ts";
import { type Table, tablesOf } from "../src/tables/tables.ts";
import { makeTestDatabase, type TestDatabase } from "../src/test-database.ts";
import { model } from "./fixtures/helpdesk-model.ts";
import { emptyDatabase, engines } from "./support/empty-database.ts";

async function ask(options: DatabaseOptions, statement: string): Promise<readonly unknown[]> {
  const pool = await openPool(options);
  const { rows } = await pool.use((connection) => connection.query(statement, [])).finally(() => pool.close());
  return rows.map((row) => row.answer);
}

const here = { postgres: "current_schema()", mariadb: "DATABASE()" };
const tablesIn = async (options: DatabaseOptions) =>
  (
    await ask(
      options,
      `SELECT table_name AS answer FROM information_schema.tables WHERE table_schema = ${here[options.engine]}`,
    )
  ).toSorted();

/** The test databases on the server. `test:db` runs one file at a time. */
const databasesIn = (options: DatabaseOptions) =>
  ask(
    options,
    options.engine === "postgres"
      ? "SELECT datname AS answer FROM pg_database WHERE datname LIKE 'check%' ORDER BY 1"
      : "SELECT schema_name AS answer FROM information_schema.schemata WHERE schema_name LIKE 'check%' ORDER BY 1",
  );

function helpdesk(engine: DatabaseOptions["engine"]): readonly Table[] {
  const made = tablesOf(engine, model, () => undefined);
  assert.ok(made.ok);
  return made.tables;
}

/** An empty database, and `make` for test databases beside it, which are removed before it. */
async function prepare(t: TestContext, engine: DatabaseOptions["engine"]) {
  const made: TestDatabase[] = [];
  // What is registered first runs first.
  t.after(() => Promise.all(made.map(({ remove }) => remove())));
  const setup = await emptyDatabase(t, engine);
  const make = async (tables?: readonly Table[]) => {
    const database = await makeTestDatabase(setup, tables);
    made.push(database);
    return database;
  };
  return { setup, make };
}

/** The same server at another port, which goes away as soon as somebody says `word`. */
async function goesAwayAt(t: TestContext, options: DatabaseOptions, word: string): Promise<DatabaseOptions> {
  const sockets = new Set<Socket>();
  const goAway = () => {
    server.close();
    for (const socket of sockets) {
      socket.destroy();
    }
  };
  const server = createServer((client) => {
    const real = connect(Number(options.port), options.host);
    for (const socket of [client, real]) {
      sockets.add(socket);
      socket.on("error", () => {});
    }
    client.on("close", () => real.destroy());
    real.on("close", () => client.destroy()).on("data", (data) => client.write(data));
    client.on("data", (data) => (data.includes(word) ? goAway() : real.write(data)));
  });
  t.after(goAway);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { ...options, host: "127.0.0.1", port };
}

for (const engine of engines) {
  test(`${engine}: RFC 33 rules 4 and 5: two test databases with the tables of a model, each on its own`, async (t) => {
    const { setup, make } = await prepare(t, engine);
    const [one, two] = await Promise.all([make(helpdesk(engine)), make(helpdesk(engine))]);
    assert.match(one.name, /^check_[0-9a-f]{16}$/);
    assert.match(two.name, /^check_[0-9a-f]{16}$/);
    assert.notEqual(one.name, two.name);
    for (const { name } of [one, two]) {
      // On PostgreSQL, the part for everything later of a table that is split by month is a table too.
      const given = helpdesk(engine).flatMap(({ name: table, splitBy }) =>
        engine === "postgres" && splitBy !== undefined ? [table, `${table}_rest`] : [table],
      );
      assert.ok(given.includes("ticket"));
      assert.deepEqual(await tablesIn({ ...setup, name }), [...given, "sys_test"].toSorted());
    }
    // Nothing is written beside them.
    assert.deepEqual(await tablesIn(setup), []);
    await one.remove();
    assert.deepEqual(await databasesIn(setup), [two.name]);
  });

  // The first use of such a database: only a server can show it.
  test(`${engine}: RFC 38 rule 1: nobody has a role in a workspace in which they are no member`, async (t) => {
    const { setup, make } = await prepare(t, engine);
    const { name } = await make(helpdesk(engine));
    const [acme, birch, member] = ["a", "b", "c"].map((last) => `'019b0000-0000-7000-8000-00000000000${last}'`);
    const now = "'2026-01-01 00:00:00'";
    const role = (workspace: string | undefined) =>
      ask(
        { ...setup, name },
        `INSERT INTO sys_member_role (workspace_id, member_id, role, given_at)
         VALUES (${workspace}, ${member}, 'admin', ${now})`,
      );
    await ask(
      { ...setup, name },
      `INSERT INTO sys_member (workspace_id, id, version, edit_version, created_at, updated_at, kind, state)
       VALUES (${acme}, ${member}, 1, 1, ${now}, ${now}, 'person', 'active')`,
    );
    await assert.rejects(role(birch), { name: "DatabaseError", code: "database.reference" });
    await role(acme);
    assert.deepEqual(await ask({ ...setup, name }, "SELECT role AS answer FROM sys_member_role"), ["admin"]);
  });

  test(`${engine}: RFC 33 rule 4: without tables, it has only the time at which it was made`, async (t) => {
    const { setup, make } = await prepare(t, engine);
    const { name } = await make();
    assert.deepEqual(await tablesIn({ ...setup, name }), ["sys_test"]);
    const age = {
      postgres: "SELECT abs(extract(epoch FROM now() - made_at)) < 60 AS answer FROM sys_test",
      mariadb: "SELECT ABS(TIMESTAMPDIFF(SECOND, made_at, UTC_TIMESTAMP(3))) < 60 AS answer FROM sys_test",
    };
    assert.deepEqual((await ask({ ...setup, name }, age[engine])).map(Boolean), [true]);
  });

  test(`${engine}: RFC 16 rules 36 and 52: a plan is only for a statement that a session may send`, async (t) => {
    const { setup, make } = await prepare(t, engine);
    const { name, planOf, renewStatistics } = await make(helpdesk(engine));
    const database = await openDatabase({ ...setup, name });
    t.after(() => database.close(AbortSignal.timeout(2000)));
    const acme = "019b0000-0000-7000-8000-00000000000a";
    const birch = "019b0000-0000-7000-8000-00000000000b";
    await renewStatistics("ticket");
    // A name is no more than a name.
    await assert.rejects(renewStatistics("ticket; DROP TABLE ticket"), { name: "DatabaseError" });
    const query = await database.read(acme, async ({ build }) =>
      build.selectFrom("ticket").select("id").where("workspace_id", "=", acme),
    );
    assert.match(await planOf(acme, query), /ticket/);
    await assert.rejects(planOf(birch, query), TypeError);
    const text = { compile: () => ({ sql: "SELECT 1", parameters: [] }) } as unknown as typeof query;
    await assert.rejects(planOf(acme, text), TypeError);
  });

  test(`${engine}: RFC 33 rule 5: a test that left a connection open leaves no database`, async (t) => {
    const { setup, make } = await prepare(t, engine);
    const { name, remove } = await make();
    const forgotten = await openPool({ ...setup, name });
    try {
      await remove();
      // A second time does nothing.
      await remove();
      assert.deepEqual(await databasesIn(setup), []);
    } finally {
      await forgotten.close();
    }
  });

  test(`${engine}: RFC 33 rule 5: no database is left when a table cannot be made`, async (t) => {
    const { setup, make } = await prepare(t, engine);
    const [table] = helpdesk(engine);
    assert.ok(table);
    await assert.rejects(make([table, table]), { name: "DatabaseError", code: "database.failed" });
    assert.deepEqual(await databasesIn(setup), []);
  });

  test(`${engine}: RFC 33 rule 5: a server that goes away in the middle gives an error that shows nothing`, async (t) => {
    const removed: string[] = [];
    t.after(async () => {
      for (const name of removed) {
        await ask(setup, `DROP DATABASE ${name}`);
      }
    });
    const setup = await emptyDatabase(t, engine);
    const away = await goesAwayAt(t, setup, "sys_test");
    const error = await makeTestDatabase(away).then(
      () => assert.fail("It was made."),
      (reason) => reason,
    );
    // The mark of a killed run is missing here, so nobody else removes it.
    removed.push(...(await databasesIn(setup)).map(String));
    assert.deepEqual([error.name, error.code], ["DatabaseError", "database.unavailable"]);
    for (const secret of [String(setup.password?.reveal()), String(away.port), away.host]) {
      assert.equal(inspect(error).includes(secret), false, secret);
    }
  });
}
