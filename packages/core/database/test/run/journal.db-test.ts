import assert from "node:assert/strict";
import { test } from "node:test";
import { openPool } from "../../src/connect/connect.ts";
import { makeJournal, onServer } from "../../src/run/journal.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";

const here = { postgres: "current_schema()", mariadb: "DATABASE()" };
/** `-` stands for a column that may be empty. */
const expected = [
  ...["sys_migration.migration", "sys_migration.part", "sys_migration.step", "sys_migration.name"],
  ...["-sys_migration.change", "sys_migration.started_at", "-sys_migration.finished_at"],
  ...["sys_migration_lease.id", "sys_migration_lease.holder", "sys_migration_lease.expires_at"],
  ...["sys_process.id", "sys_process.migration", "sys_process.seen_at"],
];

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
      if (engine === "mariadb") {
        // The server of the tests is strict by itself, so the setting is looked at.
        const mode = await onServer(pool, engine, (query) => query("SELECT @@SESSION.sql_mode AS mode", []));
        assert.match(String(mode.rows[0]?.mode), /^STRICT_ALL_TABLES,/);
      }
    } finally {
      await pool.close();
    }
  });
}
