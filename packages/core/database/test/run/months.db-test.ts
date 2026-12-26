// The history is split by month: which month a row stands in, and what the procedure that makes one refuses.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type DatabaseOptions, type Engine, openDatabase, openPool } from "../../src/connect/connect.ts";
import { announce, fits } from "../../src/run/fits.ts";
import { contract, expand } from "../../src/run/run.ts";
import { quoted } from "../../src/tables/tables.ts";
import { DatabaseError, isConflict } from "../../src/transaction/transaction.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, letLeaseEnd } from "../support/history.ts";
import { idOf } from "../support/tables.ts";
import { askServer, goesAwayAt, tablesOnServer } from "../support/tables-on-server.ts";

const splitTables = ["sys_commit", "sys_change", "sys_change_values", "sys_change_large"];
const [acme, one, two] = ["a", "1", "2"].map((last) => `019b0000-0000-7000-8000-00000000000${last}`);
const utc = (date: Date) => date.toISOString().slice(0, 10);
/** The first day of a month, so many months from now. */
const month = (from: number) => {
  const now = new Date();
  return utc(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + from, 1)));
};
const partOf = (day: string) => day.slice(0, 7).replace("-", "");
const add = (table: string, day: string) => `CALL sys_add_month('${table}', '${day}')`;

/** The parts of a table, each by the month in its name. */
const partsOf: Readonly<Record<Engine, (table: string) => string>> = {
  postgres: (table) =>
    `SELECT inhrelid::regclass::text AS place, right(inhrelid::regclass::text, 6) AS part
     FROM pg_inherits WHERE inhparent = '${table}'::regclass`,
  mariadb: (table) =>
    `SELECT CONCAT(table_name, ' PARTITION (', partition_name, ')') AS place, RIGHT(partition_name, 6) AS part
     FROM information_schema.partitions WHERE table_schema = DATABASE() AND table_name = '${table}'`,
};
/** How many rows stand in each part of a table. */
async function rowsIn(database: DatabaseOptions, table: string): Promise<Readonly<Record<string, number>>> {
  const parts = await askServer(database, partsOf[database.engine](table));
  const counts = parts.map(({ place, part }) => `SELECT '${part}' AS part, COUNT(*) AS n FROM ${place}`);
  const rows = await askServer(database, counts.join(" UNION ALL "));
  return Object.fromEntries(rows.map(({ part, n }) => [/^\d{6}$/.test(String(part)) ? part : "rest", Number(n)]));
}
const commit = (id: string | undefined, at: string) =>
  `INSERT INTO sys_commit (workspace_id, id, at, action, cause, parts, events, form)
   VALUES ('${acme}', '${id}', '${at}', 'ticket.create', 'request', '[]', '[]', 1)`;

async function madeDatabase(t: TestContext, engine: Engine): Promise<DatabaseOptions> {
  const database = await emptyDatabase(t, engine);
  const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
  assert.ok((await expand({ database, history })).ok);
  return database;
}

for (const engine of engines) {
  const zoned = (at: string) => (engine === "postgres" ? `${at}+00` : at);
  const zone = engine === "postgres" ? "SET TIME ZONE 'Asia/Tokyo'" : "SET time_zone = '+09:00'";

  test(`${engine}: a migration makes this month and six more, and a month ends in UTC whatever zone asks`, async (t) => {
    const database = await madeDatabase(t, engine);
    const expected = [...Array.from({ length: 7 }, (_, ahead) => partOf(month(ahead))), "rest"].toSorted();
    for (const table of splitTables) {
      assert.deepEqual(Object.keys(await rowsIn(database, table)).toSorted(), expected, table);
    }
    // The same month again and one that is new, by a connection in another zone.
    await askServer(database, zone, add("sys_commit", month(2)), add("sys_commit", month(7)));
    const border = Date.parse(`${month(7)}T00:00:00Z`);
    const at = (ms: number) => zoned(new Date(border + ms).toISOString().replace("T", " ").replace("Z", ""));
    await askServer(database, commit(one, at(-1)), commit(two, at(0)));
    const { [partOf(month(6))]: before, [partOf(month(7))]: after, rest } = await rowsIn(database, "sys_commit");
    assert.deepEqual([before, after, rest], [1, 1, 0]);
  });

  test(`${engine}: a run that is cut off while it makes the months is followed by one that makes the rest`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
    for (const word of ["CREATE OR REPLACE PROCEDURE", "CALL sys_add_month('sys_change'"]) {
      const away = await goesAwayAt(t, database, word, true);
      await assert.rejects(expand({ database: away, history }), { code: "database.unavailable" }, word);
      await askServer(database, letLeaseEnd);
    }
    assert.ok((await expand({ database, history })).ok);
    for (const table of splitTables) {
      assert.equal(Object.keys(await rowsIn(database, table)).length, 8, table);
    }
  });

  test(`${engine}: a database whose history is in one piece is refused with what to do, and nothing in it changes`, async (t) => {
    const database = await madeDatabase(t, engine);
    const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
    await askServer(database, "DROP TABLE sys_commit", "CREATE TABLE sys_commit (workspace_id uuid, id uuid)");
    const before = await tablesOnServer(database);
    const open = await openDatabase(database);
    const answer = await fits(open, history).finally(() => open.close());
    assert.equal(answer?.code, "migration.unknown_version");
    assert.match(answer.fix, /^Make an empty database/);
    for (const run of [expand, contract]) {
      assert.deepEqual(await run({ database, history }), { ok: false, problems: [answer] });
    }
    assert.deepEqual(await tablesOnServer(database), before);
  });

  test(`${engine}: a database in which a table of the framework has not all columns is refused in the same way, and names it`, async (t) => {
    const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
    for (const [table, columns] of Object.entries({
      // All but the newest column.
      sys_process: `id uuid PRIMARY KEY, migration varchar(71), seen_at timestamp, ${quoted(engine, "release")} varchar(64),
        form bigint, role varchar(16), name varchar(190), connections bigint, started_at timestamp NULL`,
      sys_directory: "id uuid PRIMARY KEY",
      sys_token_key: "id smallint PRIMARY KEY",
    })) {
      const database = await madeDatabase(t, engine);
      await askServer(database, `DROP TABLE ${table}`, `CREATE TABLE ${table} (${columns})`);
      const open = await openDatabase(database);
      // As at a start: the sign comes first, and it must not fail with an error of the database.
      await announce(open, history, String(one), { release: "1", role: "web", name: "web-1" });
      const answer = await fits(open, history).finally(() => open.close());
      assert.deepEqual(answer, {
        code: "migration.unknown_version",
        message: `This database was made before the first release, and its table ${table} has another form now.`,
        where: [{ place: `table ${table}` }],
        fix: 'Make an empty database, name it in the settings, and run "migrate expand". Nothing is moved over.',
      });
      assert.deepEqual(await askServer(database, `SELECT id FROM ${table}`), []);
    }
  });

  test(`${engine}: rows in the part for later move into their month when it is made, none twice and none lost`, async (t) => {
    const database = await madeDatabase(t, engine);
    const days = [month(8), month(9), month(9)].map((day, index) => day.replace(/01$/, `0${index + 1}`));
    const ids = ["1", "2", "3"].map((last) => `019b0000-0000-7000-8000-00000000000${last}`);
    await askServer(database, ...ids.map((id, index) => commit(id, zoned(`${days[index]} 12:00:00`))));
    const all = () => askServer(database, "SELECT * FROM sys_commit ORDER BY id");
    const before = await all();
    assert.equal((await rowsIn(database, "sys_commit")).rest, 3);
    // The later one first: a month can be made between two others.
    await askServer(database, add("sys_commit", month(9)), add("sys_commit", month(8)));
    const { [partOf(month(8))]: eighth, [partOf(month(9))]: ninth, rest } = await rowsIn(database, "sys_commit");
    assert.deepEqual([eighth, ninth, rest], [1, 2, 0]);
    assert.deepEqual(await all(), before);
  });

  test(`${engine}: a long text that is used in two months stands in both`, async (t) => {
    const database = await madeDatabase(t, engine);
    const text = JSON.stringify("x".repeat(9000));
    for (const from of [0, 1]) {
      await askServer(
        database,
        `INSERT INTO sys_change_large (workspace_id, record, field, digest, month, value)
         VALUES ('${acme}', '${one}', 'app.fld_body', 'sha256:1', '${month(from)}', '${text}')`,
      );
    }
    const { [partOf(month(0))]: first, [partOf(month(1))]: second } = await rowsIn(database, "sys_change_large");
    assert.deepEqual([first, second], [1, 1]);
  });

  test(`${engine}: (S) the procedure takes only a month of ours, and changes nothing otherwise`, async (t) => {
    const database = await madeDatabase(t, engine);
    const today = utc(new Date());
    const wrong = [
      ...["CALL sys_add_month(NULL, CURRENT_DATE)", "CALL sys_add_month('sys_commit', NULL)"],
      ...["ticket", "sys_member", "sys_commit_rest", "SYS_COMMIT", "sys_commit ", "sys_commit; DROP TABLE ticket"].map(
        (table) => add(table, today),
      ),
      ...[month(14), "1500-01-01", "0001-01-01", "9999-12-01", "ALL", "rest", ""].map((day) => add("sys_commit", day)),
      ...(engine === "postgres"
        ? ["-infinity", "infinity", `${month(0)} BC`].map((day) => add("sys_commit", day))
        : []),
    ];
    const everything = async () => Promise.all(splitTables.map((table) => rowsIn(database, table)));
    const before = await everything();
    for (const call of wrong) {
      await assert.rejects(askServer(database, call), DatabaseError, call);
    }
    assert.deepEqual(await everything(), before);
    await askServer(database, "SELECT COUNT(*) AS n FROM ticket");
  });

  test(`${engine}: each month is made at the first try while eight connections save without a pause`, async (t) => {
    const database = await madeDatabase(t, engine);
    const pool = await openPool({ ...database, max: 9 });
    let isOver = false;
    let longest = 0;
    // Each keeps its connection, so nearly always somebody has the table.
    const saving = Array.from({ length: 8 }, (_, person) =>
      pool.use(async ({ query }) => {
        for (let turn = 0; !isOver; turn += 1) {
          const begun = performance.now();
          await query(engine === "postgres" ? "BEGIN" : "START TRANSACTION", []);
          await query(commit(idOf(1000 + person * 100_000 + turn), zoned(`${month(0)} 12:00:00`)), []);
          await pause(5);
          await query("COMMIT", []);
          longest = Math.max(longest, performance.now() - begun);
        }
      }),
    );
    try {
      // Many, because one alone can be lucky. Those of the past are made in the same way.
      for (let back = 1; back <= 30; back += 1) {
        await pause(20);
        await pool.use(({ query }) => query(add("sys_commit", month(-back)), []));
      }
    } finally {
      isOver = true;
      await Promise.all(saving).finally(() => pool.close());
    }
    assert.ok(longest < 1500, `A save waited for ${Math.round(longest)} ms.`);
  });

  test(`${engine}: while somebody reads the history for long, making a month gives up, and a save waits no longer`, async (t) => {
    const database = await madeDatabase(t, engine);
    const pool = await openPool({ ...database, max: 3 });
    const over = Promise.withResolvers<void>();
    const reading = Promise.withResolvers<void>();
    const reader = pool.use(async ({ query }) => {
      await query(engine === "postgres" ? "BEGIN" : "START TRANSACTION", []);
      await query("SELECT COUNT(*) AS n FROM sys_commit", []);
      reading.resolve();
      await over.promise;
      await query("COMMIT", []);
    });
    await reading.promise;
    try {
      const begun = performance.now();
      const making = assert.rejects(
        pool.use(({ query }) => query(add("sys_commit", month(7)), [])),
        isConflict,
      );
      await pause(100);
      await pool.use(({ query }) => query(commit(one, zoned(`${month(0)} 12:00:00`)), []));
      const waited = performance.now() - begun;
      await making;
      assert.ok(waited < 1500, `${Math.round(waited)} ms`);
    } finally {
      over.resolve();
      await reader;
      await pool.close();
    }
    await askServer(database, add("sys_commit", month(7)));
    assert.equal(partOf(month(7)) in (await rowsIn(database, "sys_commit")), true);
  });
}
