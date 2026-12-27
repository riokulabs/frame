// RFC 16 rules 52 to 68 on a server. Whoever is let through gets and changes the same as if the other workspace were not
// there: the server says so, and not a second copy of the rules.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { CamelCasePlugin } from "kysely";
import { type Connection, type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { callsOf, checkedStatement } from "../../src/transaction/transaction.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { generatedStatement } from "../support/generated-ties.ts";
import { untied } from "../support/no-ties.ts";
import { builders, type Statement, treeOf } from "../support/statements.ts";
import { acme, birch, tied } from "../support/ties.ts";

const tables = {
  ticket:
    "workspace_id uuid, id varchar(9), mark varchar(40), author uuid, team_id varchar(9), n int, a int, b int, data ",
  team: "workspace_id uuid, id varchar(9), mark varchar(40), author uuid, name varchar(9)",
  message: "workspace_id uuid, id varchar(9), mark varchar(40), author uuid, ticket_id varchar(9)",
  // It belongs to no workspace, so nobody may read it through a session.
  secret: "id varchar(9), mark varchar(40)",
};
const jsonType = { postgres: "jsonb", mariadb: "json" };

/** Both workspaces have the same IDs. Only `mark` says whose a record is, and each author is the other workspace. */
function rowsOf(workspace: string): string[] {
  const [name, author] = workspace === acme ? ["acme", birch] : ["birch", acme];
  const ids = ["1", "2", "3"];
  return [
    ...ids.map(
      (id) =>
        `INSERT INTO ticket VALUES ('${workspace}', '${id}', '${name} ticket ${id}', '${author}', '1', ${id}, 1, 2, '{}')`,
    ),
    `INSERT INTO team VALUES ('${workspace}', '1', '${name} team', '${author}', 'a')`,
    ...ids.map((id) => `INSERT INTO message VALUES ('${workspace}', '${id}', '${name} message', '${author}', '${id}')`),
  ];
}

async function open(t: TestContext, engine: Engine, workspaces: readonly string[]): Promise<Pool> {
  let pool: Pool | undefined;
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => pool?.close(AbortSignal.timeout(2000)));
  const opened = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
  pool = opened;
  await opened.use(async ({ query }) => {
    for (const [table, columns] of Object.entries(tables)) {
      await query(`CREATE TABLE ${table} (${columns}${table === "ticket" ? jsonType[engine] : ""})`, []);
    }
    for (const row of workspaces.flatMap(rowsOf)) {
      await query(row, []);
    }
    if (workspaces.includes(birch)) {
      await query("INSERT INTO secret VALUES ('1', 'birch secret')", []);
    }
  });
  return opened;
}

/** `count` of MariaDB comes as a bigint. */
const asText = (_: string, value: unknown) => (typeof value === "bigint" ? String(value) : value);
const sorted = (rows: readonly unknown[]) => rows.map((row) => JSON.stringify(row, asText)).toSorted();
async function recordsOf({ query }: Connection, workspace: string) {
  const all = [];
  for (const table of ["ticket", "team", "message"]) {
    const { rows } = await query(`SELECT * FROM ${table} WHERE workspace_id = '${workspace}'`, []);
    all.push(...sorted(rows));
  }
  return all;
}

/** What a statement gives, and what is there after it. All of it is undone. */
const effectOf = (pool: Pool, { sql, parameters }: { sql: string; parameters: readonly unknown[] }) =>
  pool.use(async (connection) => {
    await connection.query("BEGIN", []);
    try {
      const { rows, count } = await connection.query(sql, parameters);
      const seen = { rows: sorted(rows), count };
      const isChange = !sql.startsWith("select");
      return {
        ...{ seen, own: isChange ? await recordsOf(connection, acme) : [] },
        others: isChange ? await recordsOf(connection, birch) : undefined,
      };
    } finally {
      await connection.query("ROLLBACK", []);
    }
  });

/** Two databases: one with both workspaces, and one in which Acme is alone. */
async function compare(t: TestContext, engine: Engine) {
  const both = await open(t, engine, [acme, birch]);
  const alone = await open(t, engine, [acme]);
  const before = await both.use((connection) => recordsOf(connection, birch));
  return async (statement: Parameters<typeof effectOf>[1], what: string) => {
    const [found, expected] = [await effectOf(both, statement), await effectOf(alone, statement)];
    assert.deepEqual({ ...found.seen, own: found.own }, { ...expected.seen, own: expected.own }, what);
    assert.deepEqual(found.others ?? before, before, what);
  };
}

const passes = (statement: Statement, engine: Engine) => {
  try {
    return checkedStatement({ toOperationNode: () => treeOf(statement) }, engine, acme);
  } catch (error) {
    assert.ok(error instanceof TypeError, String(error));
    return undefined;
  }
};

/** The calls of a pool, and each text that reaches its server. */
function watched(engine: Engine, pool: Pool) {
  const sent: string[] = [];
  const use: Pool["use"] = (run) =>
    pool.use((connection) =>
      run({
        ...connection,
        query(text, values) {
          sent.push(text);
          return connection.query(text, values);
        },
      }),
    );
  return { sent, ...callsOf(engine, { ...pool, use }) };
}

type Runnable = Parameters<Session["run"]>[0];
/** The ways of the builder to run something by itself, also after it was changed. */
const otherWays = ({ build }: Session): (() => Promise<unknown>)[] => {
  const mine = (builder: Session["build"]) =>
    builder.selectFrom("ticket").select("id").where("workspace_id", "=", acme);
  const plugin = new CamelCasePlugin();
  return [
    ...[build, build.withPlugin(plugin), build.withoutPlugins(), build.withSchema("public")].flatMap((builder) => [
      () => mine(builder).execute(),
      () => mine(builder).executeTakeFirstOrThrow(),
      () => mine(builder).stream().next(),
      () => mine(builder).explain(),
      () => builder.executeQuery(mine(builder).compile()),
      () => builder.getExecutor().executeQuery(mine(builder).compile()),
      () => builder.connection().execute((inner) => mine(inner).execute()),
      () => builder.transaction().execute((inner) => mine(inner).execute()),
      () => builder.startTransaction().execute(),
      () => builder.introspection.getTables(),
      () => builder.schema.dropTable("ticket").execute(),
    ]),
  ];
};

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 53 to 65: what is let through neither sees nor changes the other workspace`, async (t) => {
    const isTheSame = await compare(t, engine);
    for (const [what, statement] of Object.entries(tied(builders[engine]))) {
      await isTheSame(checkedStatement({ toOperationNode: () => treeOf(statement) }, engine, acme), what);
    }
  });

  test(`${engine}: RFC 16 rules 53 to 65: the same for generated statements, and without one tie each is refused`, async (t) => {
    const isTheSame = await compare(t, engine);
    const count = 250;
    let passed = 0;
    for (let seed = 1; seed <= count; seed += 1) {
      const { statement, ties } = generatedStatement(engine, seed);
      const checked = passes(statement, engine);
      if (checked !== undefined) {
        passed += 1;
        await isTheSame(checked, `seed ${seed}: ${checked.sql}`);
        for (let without = 1; without <= ties; without += 1) {
          const less = generatedStatement(engine, seed, without).statement;
          assert.equal(passes(less, engine), undefined, `seed ${seed}, without tie ${without}`);
        }
      }
    }
    assert.ok(passed >= count / 3 && passed < count, `${passed} of ${count} are let through`);
  });

  test(`${engine}: RFC 16 rules 52 and 68: nothing that is refused arrives, and the next statement gets its own answer`, async (t) => {
    const { sent, transaction } = watched(engine, await open(t, engine, [acme, birch]));
    const { count } = await transaction(acme, async (session) => {
      for (const [what, statement] of Object.entries(untied(builders[engine]))) {
        assert.throws(() => session.run(statement as Runnable), TypeError, what);
        assert.throws(() => session.rows(statement as Runnable, {}), TypeError, what);
      }
      for (const way of otherWays(session)) {
        await assert.rejects(way, TypeError, String(way));
      }
      // Whoever changes the session does not change whose it is.
      Object.assign(session, { workspaceId: birch });
      const list = session.build.selectFrom("ticket").select("id");
      assert.throws(() => session.run(list.where("workspace_id", "=", birch)), TypeError);
      return { count: await session.run(list.where("workspace_id", "=", acme)) };
    });
    assert.equal(count, 3);
    assert.deepEqual(
      sent.filter((text) => !/^(?:BEGIN|START|SET|SELECT pg_catalog\.set_config|COMMIT)/.test(text)),
      [
        {
          postgres: 'select "id" from "ticket" where "workspace_id" = $1',
          mariadb: "select `id` from `ticket` where `workspace_id` = ?",
        }[engine],
      ],
    );
  });
}
