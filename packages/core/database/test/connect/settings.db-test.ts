import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type DatabaseOptions, type Engine, openPool, type Pool } from "../../src/connect/connect.ts";
import { callsOf } from "../../src/transaction/transaction.ts";
import { stored } from "../../src/transaction/values.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const question = {
  postgres:
    "SELECT current_user AS account, current_database() AS name, current_setting('work_mem') AS memory, " +
    "current_setting('application_name') AS app",
  mariadb: "SELECT SUBSTRING_INDEX(CURRENT_USER(), '@', 1) AS account, DATABASE() AS name",
};

/** Opens the database in a program of its own, because a driver may read the environment when it is loaded. */
async function askFrom(environment: Record<string, string>, options: DatabaseOptions, password: string | undefined) {
  const program = `
    import { openPool } from ${JSON.stringify(fileURLToPath(import.meta.resolve("../../src/connect/connect.ts")))};
    const { password, ...options } = JSON.parse(process.env.TEST_OPTIONS);
    const given = password === undefined ? {} : { password: { reveal: () => password } };
    try {
      const pool = await openPool({ ...options, ...given });
      const { rows } = await pool.use(({ query }) => query(${JSON.stringify(question[options.engine])}, []));
      await pool.close();
      console.log(JSON.stringify(rows[0]));
    } catch (error) {
      console.log(JSON.stringify(error.code));
    }`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "--eval", program], {
    env: { ...environment, TEST_OPTIONS: JSON.stringify({ ...options, password }) },
    timeout: 20_000,
  });
  return JSON.parse(stdout);
}

/** Everything that a driver looks for on a computer, and each of it wrong but the password. */
async function strangeComputer(t: TestContext, { host, port, name, user }: DatabaseOptions, password: string) {
  const home = await mkdtemp(join(tmpdir(), "settings-"));
  t.after(() => rm(home, { recursive: true }));
  const file = join(home, ".pgpass");
  await writeFile(file, `${host}:${port}:${name}:${user}:${password}\n`, { mode: 0o600 });
  return {
    ...{ HOME: home, PGPASSFILE: file, PGPASSWORD: password },
    ...{
      PGHOST: "127.0.0.9",
      PGPORT: "1",
      PGUSER: "nobody",
      PGDATABASE: "nothing",
      USER: "nobody",
      USERNAME: "nobody",
    },
    ...{ PGSSLMODE: "no-verify", PGSSLNEGOTIATION: "direct", PGCONNECT_TIMEOUT: "1" },
    ...{ PGOPTIONS: "-c work_mem=77MB", PGAPPNAME: "strange", PGREPLICATION: "database", PGCLIENTENCODING: "LATIN1" },
  };
}

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 42: nothing comes from the environment or from files of the computer`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const password = options.password?.reveal() ?? "";
    const strange = await strangeComputer(t, options, password);
    const expected = {
      postgres: { account: "postgres", name: options.name, memory: "4MB", app: "" },
      mariadb: { account: "root", name: options.name },
    };
    assert.deepEqual(await askFrom(strange, options, password), expected[engine]);
    // The right password stands in PGPASSWORD and in the password file.
    assert.equal(await askFrom(strange, options, undefined), "database.unavailable");
    // PGSSLMODE says that no certificate is checked.
    assert.equal(await askFrom(strange, { ...options, tls: { ca: "" } }, password), "database.unavailable");
  });
}

const acme = "019b0000-0000-7000-8000-00000000000a";

/** Everything that rule 42 names, with a value that would change a result. */
const wrong: Record<Engine, readonly string[]> = {
  postgres: [
    "SET TIME ZONE 'America/New_York'",
    "SET DateStyle = 'SQL, DMY'",
    "SET extra_float_digits = 0",
    "SET search_path = elsewhere",
    "SET client_encoding = 'LATIN1'",
    "CREATE TEMPORARY TABLE IF NOT EXISTS desk (LIKE public.desk)",
    `INSERT INTO pg_temp.desk (workspace_id, id, name) VALUES ('${acme}', 99, 'not')`,
  ],
  mariadb: [
    "SET time_zone = '-05:00'",
    "SET sql_mode = ''",
    "SET foreign_key_checks = 0",
    "SET sql_select_limit = 1",
    "SET NAMES latin1",
    "SET completion_type = 1",
  ],
};
const tables: Record<Engine, readonly string[]> = {
  postgres: [
    `CREATE TABLE desk (workspace_id uuid, id bigint PRIMARY KEY, made timestamptz(3) DEFAULT now(), n double precision,
      name varchar(5))`,
    "CREATE SCHEMA elsewhere",
    "CREATE TABLE elsewhere.desk (workspace_id uuid, id bigint)",
  ],
  mariadb: [
    `CREATE TABLE desk (workspace_id uuid, id bigint PRIMARY KEY, made datetime(3) DEFAULT CURRENT_TIMESTAMP(3), n double,
      name varchar(5), day date, other bigint, FOREIGN KEY (other) REFERENCES desk (id)) ENGINE=InnoDB CHARSET utf8mb4`,
  ],
};

for (const engine of engines) {
  test(`${engine}: RFC 16 rule 42: what somebody else set on the connection changes nothing`, async (t) => {
    // The computer is in another time zone too.
    const zone = process.env["TZ"] ?? "UTC";
    process.env["TZ"] = "America/New_York";
    t.after(() => {
      process.env["TZ"] = zone;
    });
    const options = await emptyDatabase(t, engine);
    const pool = await openPool({ ...options, max: 1 });
    // Within the call, because the pool cleans a connection between two of them.
    const useAfter: (texts: readonly string[]) => Pool["use"] = (texts) => (run) =>
      pool.use(async (connection) => {
        for (const text of texts) {
          await connection.query(text, []);
        }
        return run(connection);
      });
    const { transaction } = callsOf(engine, { ...pool, use: useAfter(wrong[engine]) });
    const shape = { id: "integer", made: "datetime", n: "float", name: "text" } as const;
    const rows = [
      { id: 1, made: "2026-07-01T10:00:00.500Z", n: 0.1 + 0.2, name: "\u{1f600}\u00e9" },
      { id: 2, made: "2026-01-01T00:00:00.000Z", n: 1e308, name: "b" },
    ];
    try {
      await useAfter(tables[engine])(async () => {});
      await transaction(acme, async ({ build, run }) => {
        for (const row of rows) {
          await run(
            build.insertInto("desk").values({ workspace_id: acme, ...row, made: stored("datetime", row.made) }),
          );
        }
      });
      const found = await transaction(acme, (session) =>
        session.rows(
          session.build
            .selectFrom("desk")
            .select(["id", "made", "n", "name"])
            .where("workspace_id", "=", acme)
            .orderBy("id"),
          shape,
        ),
      );
      assert.deepEqual(found, rows);
      // Somebody else finds them too: they were not written into a table that only this connection has.
      const other = await openPool({ ...options, max: 1 });
      const seen = await other
        .use(({ query }) => query("SELECT id FROM desk ORDER BY id", []))
        .finally(() => other.close());
      assert.deepEqual(
        seen.rows.map(({ id }) => Number(id)),
        [1, 2],
      );

      const [now] = await transaction(acme, async ({ build, run, rows: read }) => {
        await run(build.insertInto("desk").values({ workspace_id: acme, id: 4 }));
        const query = build.selectFrom("desk").select("made").where("workspace_id", "=", acme).where("id", "=", 4);
        return read(query, { made: "datetime" });
      });
      const away = Math.abs(Date.parse(now?.made ?? "") - Date.now());
      assert.ok(away < 60_000, `the time of the server is ${away} ms away`);

      // What a server only refuses when it is told to.
      const refused = {
        postgres: [{ name: "sixsix" }],
        mariadb: [{ name: "sixsix" }, { day: "2026-00-10" }, { other: 7 }],
      };
      for (const values of refused[engine]) {
        await assert.rejects(
          transaction(acme, ({ build, run }) =>
            run(build.insertInto("desk").values({ workspace_id: acme, id: 3, ...values })),
          ),
          { name: "DatabaseError", code: "other" in values ? "database.reference" : "database.failed" },
          JSON.stringify(values),
        );
      }
    } finally {
      await pool.close(AbortSignal.timeout(2000));
    }
  });
}

const names = [
  ...["search_path", "TimeZone", "DateStyle", "extra_float_digits", "client_encoding", "lock_timeout"],
  ...["idle_in_transaction_session_timeout", "statement_timeout", "transaction_isolation", "transaction_read_only"],
];
const allSettings = `SELECT ${names.map((name) => `current_setting('${name}') AS "${name}"`).join(", ")}`;

test("postgres: (S) what a transaction sets ends with it, so the next one on the connection finds nothing of it", {
  skip: !engines.includes("postgres"),
}, async (t) => {
  const pool = await openPool({ ...(await emptyDatabase(t, "postgres")), max: 1 });
  try {
    await pool.use(async (connection) => {
      const seen = async () => ({ ...(await connection.query(allSettings, [])).rows[0] });
      // The same connection all the time, and nobody cleans it in between: DISCARD ALL would hide a setting that stays.
      const { read, transaction } = callsOf("postgres", { ...pool, use: (run) => run(connection) });
      const before = await seen();
      const inside = {
        ...{ search_path: "public, pg_temp", TimeZone: "UTC", DateStyle: "ISO, MDY", extra_float_digits: "1" },
        ...{ client_encoding: "UTF8", lock_timeout: "3s", idle_in_transaction_session_timeout: "10s" },
      };
      for (const [company, statementMs, statement_timeout] of [
        [acme, 700, "700ms"],
        [acme.replace("0a", "0b"), 900, "900ms"],
      ] as const) {
        const own = { ...inside, statement_timeout };
        const reading = { ...own, transaction_isolation: "repeatable read", transaction_read_only: "on" };
        const changing = { ...own, transaction_isolation: "read committed", transaction_read_only: "off" };
        await read(company, async () => assert.deepEqual(await seen(), reading), { statementMs });
        assert.deepEqual(await seen(), before, "after a read");
        await transaction(company, async () => assert.deepEqual(await seen(), changing), { statementMs });
        assert.deepEqual(await seen(), before, "after a change");
        for (const fails of [
          () => Promise.reject(new Error("by the function")),
          () => connection.query("SELECT 1 / 0", []),
        ]) {
          await assert.rejects(transaction(company, fails, { statementMs }));
          assert.deepEqual(await seen(), before, "after one that failed");
        }
      }
    });
  } finally {
    await pool.close();
  }
});

test("postgres: (S) if a setting is refused, the transaction that has begun already goes with its connection", {
  skip: !engines.includes("postgres"),
}, async (t) => {
  const pool = await openPool({ ...(await emptyDatabase(t, "postgres")), max: 1 });
  const number = async () => (await pool.use(({ query }) => query("SELECT pg_backend_pid() AS n", []))).rows[0]?.["n"];
  try {
    const before = await number();
    const wrongly = callsOf("postgres", {
      ...pool,
      use: (run) =>
        pool.use((connection) =>
          run({ ...connection, query: (text, values) => connection.query(text.replace("'3000'", "'soon'"), values) }),
        ),
    });
    await assert.rejects(
      wrongly.read(acme, async () => assert.fail("it ran")),
      { code: "database.failed" },
    );
    assert.notEqual(await number(), before, "somebody else got the connection");
    const idle =
      "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'";
    assert.deepEqual((await pool.use(({ query }) => query(idle, []))).rows, []);
    await callsOf("postgres", pool).read(acme, async () => {});
  } finally {
    await pool.close();
  }
});
