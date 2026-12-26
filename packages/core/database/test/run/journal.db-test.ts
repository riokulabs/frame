import assert from "node:assert/strict";
import { test } from "node:test";
import { type Connection, openPool } from "../../src/connect/connect.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const here = { postgres: "current_schema()", mariadb: "DATABASE()" };
/** `-` stands for a column that may be empty. */
const expected = [
  ...["sys_migration.migration", "sys_migration.part", "sys_migration.step", "sys_migration.name"],
  ...["-sys_migration.change", "sys_migration.started_at", "-sys_migration.finished_at"],
  ...["sys_migration_lease.id", "sys_migration_lease.holder", "sys_migration_lease.expires_at"],
  ...["sys_process.id", "sys_process.migration", "sys_process.seen_at", "-sys_process.release", "-sys_process.form"],
  ...["-sys_process.role", "-sys_process.name", "-sys_process.connections", "-sys_process.started_at"],
  "-sys_process.plan",
];

/** What an account can have set. */
const others = {
  postgres: [
    ...["SET search_path = pg_temp, public", "SET TimeZone = 'Asia/Tokyo'", "SET DateStyle = 'German'"],
    ...["SET extra_float_digits = -5", "SET client_encoding = 'LATIN1'"],
  ],
  mariadb: [
    "SET NAMES latin1",
    "SET SESSION time_zone = '+09:00', foreign_key_checks = 0, unique_checks = 0, sql_select_limit = 5, sql_mode = ''",
  ],
};
const asked = {
  postgres: `SELECT current_setting('search_path') AS path, current_setting('TimeZone') AS zone,
    current_setting('DateStyle') AS dates, current_setting('extra_float_digits') AS digits,
    current_setting('client_encoding') AS encoding`,
  mariadb: `SELECT @@SESSION.time_zone AS zone, CONCAT_WS(' ', @@SESSION.foreign_key_checks, @@SESSION.unique_checks) AS checks,
    CAST(@@SESSION.sql_select_limit AS CHAR) AS most, @@SESSION.sql_mode AS mode, @@SESSION.character_set_client AS encoding`,
};
const own = {
  postgres: { path: "public, pg_temp", zone: "UTC", dates: "ISO, DMY", digits: "1", encoding: "UTF8" },
  mariadb: {
    ...{ zone: "+00:00", checks: "ON ON", most: "18446744073709551615", encoding: "utf8mb4" },
    mode: "STRICT_ALL_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION",
  },
};

for (const engine of engines) {
  test(`${engine}: RFC 19 rule 15: several first runs at once make the three tables, and a later one keeps them`, async (t) => {
    for (let round = 0; round < 5; round += 1) {
      const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 4 });
      try {
        const make = () => onServer(pool, engine, (query) => makeJournal(query, engine));
        await Promise.all([make(), make(), make(), make()]);
        const { rows } = await pool.use(({ query }) =>
          query(
            `SELECT table_name AS t, column_name AS c, is_nullable AS n FROM information_schema.columns
             WHERE table_schema = ${here[engine]} ORDER BY table_name, ordinal_position`,
            [],
          ),
        );
        assert.deepEqual(
          rows.map(({ t, c, n }) => `${n === "YES" ? "-" : ""}${t}.${c}`),
          expected,
        );
        await pool.use(({ query }) =>
          query("INSERT INTO sys_migration_lease VALUES (1, 7, '2026-01-01 00:00:00')", []),
        );
        await make();
        const kept = await pool.use(({ query }) => query("SELECT holder FROM sys_migration_lease", []));
        assert.deepEqual(
          kept.rows.map(({ holder }) => Number(holder)),
          [7],
        );
      } finally {
        await pool.close();
      }
    }
  });

  test(`${engine}: RFC 19: a table that cannot be made is an error`, async (t) => {
    const pool = await openPool({ ...(await emptyDatabase(t, engine)), max: 1 });
    try {
      const work = onServer(pool, engine, (query) =>
        makeJournal(
          (text, values) =>
            query(
              text
                .replace('CREATE TABLE "sys_process', 'CREATE NOTHING "sys_process')
                .replace("CREATE TABLE `sys_process", "CREATE NOTHING `sys_process"),
              values,
            ),
          engine,
        ),
      );
      await assert.rejects(work, { name: "DatabaseError", code: "database.failed" });
    } finally {
      await pool.close();
    }
  });

  test(`${engine}: RFC 19: the name of a step that is too long is refused, and not cut`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const pool = await openPool({ ...options, max: 1 });
    try {
      const write = (step: string) =>
        onServer(pool, engine, async (query) => {
          await makeJournal(query, engine);
          await query(
            `INSERT INTO sys_migration (migration, part, step, name, started_at)
             VALUES ('sha256:a', 'expand', '${step}', '0001', '2026-01-01 00:00:00')`,
            [],
          );
        });
      await write("ü".repeat(190));
      await assert.rejects(write("a".repeat(191)), { code: "database.failed" });
      const { rows } = await pool.use(({ query }) => query("SELECT step FROM sys_migration", []));
      assert.deepEqual(rows, [{ step: "ü".repeat(190) }]);
    } finally {
      await pool.close();
    }
  });
  test(`${engine}: RFC 16 rule 42: a run has its own settings, whatever the account has`, async (t) => {
    const options = await emptyDatabase(t, engine);
    const pool = await openPool({ ...options, max: 1 });
    try {
      const { rows } = await pool.use(async (connection) => {
        for (const other of others[engine]) {
          await connection.query(other, []);
        }
        const same = { ...pool, use: <T>(work: (one: Connection) => Promise<T>) => work(connection) };
        return onServer(same, engine, (query) => query(asked[engine], []));
      });
      assert.deepEqual(rows, [own[engine]]);
    } finally {
      await pool.close();
    }
  });
}
