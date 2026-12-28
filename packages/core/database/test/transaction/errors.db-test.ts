import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { Ref } from "@unpublished/schema";
import { type DatabaseOptions, type Engine, type KeyUse, openDatabase, openPool } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const app = (id: string): Ref => ({ owner: "app", id });
const [ticket, team] = [app("col_ticket"), app("col_team")];

/** By hand, as RFC 17 gives it. What it does not name, nobody knows. */
const known: Record<string, KeyUse> = {
  "ticket sys_uq_name": { collection: ticket, fields: [app("fld_name")] },
  "ticket sys_fk_team": { collection: ticket, fields: [app("fld_team")] },
  "ticket sys_pk_ticket": { collection: ticket, fields: [] },
  "team sys_pk_team": { collection: team, fields: [] },
  "ticket PRIMARY": { collection: ticket, fields: [] },
  "team PRIMARY": { collection: team, fields: [] },
};
const keyOf = (constraint: string, table: string): KeyUse | undefined => known[`${table} ${constraint}`];

const tables = [
  "CREATE TABLE team (workspace_id uuid, id bigint, CONSTRAINT sys_pk_team PRIMARY KEY (workspace_id, id))",
  `CREATE TABLE ticket (workspace_id uuid, id bigint, name varchar(60), code bigint, team_id bigint,
    CONSTRAINT sys_pk_ticket PRIMARY KEY (workspace_id, id), CONSTRAINT sys_uq_name UNIQUE (workspace_id, name),
    CONSTRAINT sys_uq_code UNIQUE (workspace_id, code),
    CONSTRAINT sys_fk_team FOREIGN KEY (workspace_id, team_id) REFERENCES team (workspace_id, id) ON DELETE RESTRICT)`,
];
/** Its end looks like that of an error of MariaDB. */
const secret = "geheim' for key 'PRIMARY";
const secretNumber = 48151623;

async function desk(t: TestContext, engine: Engine): Promise<DatabaseOptions> {
  const options = { ...(await emptyDatabase(t, engine)), max: 1 };
  const pool = await openPool(options);
  const rows = [
    `INSERT INTO team VALUES ('${acme}', ${secretNumber})`,
    `INSERT INTO ticket VALUES ('${acme}', ${secretNumber}, '${secret.replaceAll("'", "''")}', ${secretNumber}, ${secretNumber})`,
  ];
  for (const text of [...tables, ...rows]) {
    await pool.use((connection) => connection.query(text, []));
  }
  await pool.close();
  return options;
}
const add =
  (table: string, values: Record<string, unknown>) =>
  ({ build, run }: Session) =>
    run(build.insertInto(table).values({ workspace_id: acme, ...values }));

interface Case {
  readonly run: (session: Session) => Promise<unknown>;
  readonly code: string;
  readonly use?: KeyUse;
  /** The code of the server and the name of the constraint, on each. */
  readonly postgres: readonly [string, string?];
  readonly mariadb: readonly [number, string?];
}
const unique = "database.unique";
const reference = "database.reference";
const cases: Readonly<Record<string, Case>> = {
  "a taken value": {
    run: add("ticket", { id: 2, name: secret }),
    ...{ code: unique, use: { collection: ticket, fields: [app("fld_name")] } },
    ...{ postgres: ["23505", "sys_uq_name"], mariadb: [1062, "sys_uq_name"] },
  },
  "a value that a change takes": {
    run: async (session) => {
      await add("ticket", { id: 2, name: "free" })(session);
      const { build, run } = session;
      await run(build.updateTable("ticket").set({ name: secret }).where("workspace_id", "=", acme).where("id", "=", 2));
    },
    ...{ code: unique, use: { collection: ticket, fields: [app("fld_name")] } },
    ...{ postgres: ["23505", "sys_uq_name"], mariadb: [1062, "sys_uq_name"] },
  },
  "a taken value of a constraint that nobody knows": {
    run: add("ticket", { id: 2, code: secretNumber }),
    code: unique,
    ...{ postgres: ["23505", "sys_uq_code"], mariadb: [1062, "sys_uq_code"] },
  },
  "a taken ID of a ticket": {
    run: add("ticket", { id: secretNumber }),
    ...{ code: unique, use: { collection: ticket, fields: [] } },
    ...{ postgres: ["23505", "sys_pk_ticket"], mariadb: [1062, "PRIMARY"] },
  },
  "a taken ID of a team": {
    run: add("team", { id: secretNumber }),
    ...{ code: unique, use: { collection: team, fields: [] } },
    ...{ postgres: ["23505", "sys_pk_team"], mariadb: [1062, "PRIMARY"] },
  },
  "a target that is not there": {
    run: add("ticket", { id: 2, team_id: secretNumber + 1 }),
    ...{ code: reference, use: { collection: ticket, fields: [app("fld_team")] } },
    ...{ postgres: ["23503", "sys_fk_team"], mariadb: [1452, "sys_fk_team"] },
  },
  "a target that somebody points to": {
    run: ({ build, run }) => run(build.deleteFrom("team").where("workspace_id", "=", acme)),
    ...{ code: reference, use: { collection: ticket, fields: [app("fld_team")] } },
    ...{ postgres: ["23503", "sys_fk_team"], mariadb: [1451, "sys_fk_team"] },
  },
  "a value that is too long": {
    run: add("ticket", { id: 2, name: secret.repeat(5) }),
    ...{ code: "database.failed", postgres: ["22001"], mariadb: [1406] },
  },
  "a value of a wrong form": {
    run: add("ticket", { id: 2, code: secret }),
    ...{ code: "database.failed", postgres: ["22P02"], mariadb: [1366] },
  },
  "a value of a wrong form that looks like a broken link": {
    run: add("ticket", { id: 2, code: "(`d`.`ticket`, CONSTRAINT `geheim` FOREIGN KEY" }),
    ...{ code: "database.failed", postgres: ["22P02"], mariadb: [1366] },
  },
};

/** Everything of an error that somebody could print. */
const printed = (error: Error) =>
  inspect(error, { depth: null, showHidden: true }) + JSON.stringify(error) + error.stack;
const errorOf = (work: Promise<unknown>): Promise<Error & Record<string, unknown>> =>
  work.then(
    () => assert.fail("nothing was refused"),
    (error) => error,
  );

for (const engine of engines) {
  test(`${engine}: RFC 16 rules 43 to 46: an error names the collection and the fields, and no value`, async (t) => {
    const options = await desk(t, engine);
    for (const naming of [{ keyOf }, {}]) {
      const db = await openDatabase({ ...options, ...naming });
      try {
        for (const [name, { run, code, use, ...expected }] of Object.entries(cases)) {
          const error = await errorOf(db.transaction(acme, run));
          const [serverCode, constraint] = expected[engine];
          const { statement, ...cause } = error.cause as Record<string, unknown>;
          assert.deepEqual([error.name, error.code], ["DatabaseError", code], name);
          const table = use?.collection === team ? "team" : "ticket";
          assert.deepEqual(cause, { code: serverCode, ...(constraint !== undefined && { constraint, table }) }, name);
          assert.match(String(statement), /^(insert into|update|delete from) .*(\$1|\?)/, name);
          const { collection, fields } = "keyOf" in naming ? (use ?? {}) : ({} as Partial<KeyUse>);
          assert.deepEqual([error.collection, error.fields], [collection, fields], name);
          for (const value of ["geheim", String(secretNumber).slice(0, 6), acme, String(options.password?.reveal())]) {
            assert.equal(printed(error).includes(value), false, `${name}: ${value}`);
          }
        }
      } finally {
        await db.close(AbortSignal.timeout(2000));
      }
    }
  });

  test(`${engine}: RFC 16 rule 49: a server that cannot work now counts as a broken connection`, async (t) => {
    const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
    const codes = {
      postgres: ["25P03", "57P01", "57P02", "57P03", "57P05", "53100", "53300"],
      mariadb: [1021, 1040, 1047, 1053],
    }[engine];
    try {
      for (const code of codes) {
        await pool.use(async (connection) => {
          // The server says it, and goes on. So only the code can end the connection.
          const says =
            engine === "postgres"
              ? `DO $$ BEGIN RAISE EXCEPTION 'no' USING ERRCODE = '${code}'; END $$`
              : `SIGNAL SQLSTATE '45000' SET MYSQL_ERRNO = ${code}, MESSAGE_TEXT = 'no'`;
          const error = await errorOf(connection.query(says, []));
          assert.deepEqual([error.code, error.cause], ["database.unavailable", { code, statement: says }]);
          assert.equal(connection.works(), false, `${code}`);
        });
      }
      // The next call gets another one.
      assert.equal((await pool.use(({ query }) => query("SELECT 1 AS one", []))).count, 1);
    } finally {
      await pool.close(AbortSignal.timeout(2000));
    }
  });
}
