// The history is split by month: which month a row stands in, and what the procedure that makes one refuses.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type DatabaseOptions, type Engine, openDatabase, openPool } from "../../src/connect/connect.ts";
import { emptyOldMonths } from "../../src/run/old-months.ts";
import { expand } from "../../src/run/run.ts";
import { DatabaseError } from "../../src/transaction/transaction.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf } from "../support/history.ts";
import { idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const splitTables = ["sys_commit", "sys_change", "sys_change_values", "sys_change_large"];
const [acme, one] = ["a", "1"].map((last) => `019b0000-0000-7000-8000-00000000000${last}`);
const utc = (date: Date) => date.toISOString().slice(0, 10);
/** The first day of a month, so many months from now. */
const month = (from: number) => {
  const now = new Date();
  return utc(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + from, 1)));
};
const partOf = (day: string) => day.slice(0, 7).replace("-", "");
const add = (table: string, day: string) => `CALL sys_add_month('${table}', '${day}')`;
const empty = (table: string, day: string) => `CALL sys_empty_month('${table}', '${day}')`;
/** The first day of the month in which that day was, or of one before it. */
const monthOfDaysAgo = (days: number, from: number) => {
  const then = new Date(Date.now() - days * 24 * 3_600_000);
  return utc(new Date(Date.UTC(then.getUTCFullYear(), then.getUTCMonth() + from, 1)));
};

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
/** The months of a table that have a row, the oldest first. */
const monthsWithRows = async (database: DatabaseOptions, table: string): Promise<readonly string[]> =>
  Object.entries(await rowsIn(database, table))
    .filter(([, count]) => count > 0)
    .map(([part]) => part)
    .toSorted();
/** What the server itself said. */
const codeOfCause = (error: unknown) => (error instanceof DatabaseError ? error.cause?.code : String(error));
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

  test(`${engine}: (S) S-049 only a month that ended 30 days ago can be emptied, so an error in the app takes no young history`, async (t) => {
    const database = await madeDatabase(t, engine);
    const [young, old] = [monthOfDaysAgo(29, 0), monthOfDaysAgo(29, -1)];
    const days = [old, young, month(0)];
    for (const [index, day] of days.entries()) {
      await askServer(database, add("sys_commit", day), commit(idOf(index + 1), zoned(`${day} 12:00:00`)));
    }
    const kept = async () => (await askServer(database, "SELECT id FROM sys_commit ORDER BY id")).map(({ id }) => id);
    const refused = [
      ...["CALL sys_empty_month(NULL, CURRENT_DATE)", "CALL sys_empty_month('sys_commit', NULL)"],
      ...["ticket", "sys_member", "sys_commit_rest", "SYS_COMMIT", "sys_commit; DROP TABLE ticket"].map((table) =>
        empty(table, old),
      ),
      ...[young, month(0), month(1), "9999-12-01", "ALL", "rest", ""].map((day) => empty("sys_commit", day)),
      ...(engine === "postgres" ? ["-infinity", "infinity", `${old} BC`].map((day) => empty("sys_commit", day)) : []),
    ];
    for (const call of refused) {
      await assert.rejects(askServer(database, call), DatabaseError, call);
    }
    if (engine === "mariadb") {
      // With this clock, the month of now would be old.
      const later = `SET SESSION timestamp = ${Date.now() / 1000 + 100 * 24 * 3600}`;
      await assert.rejects(askServer(database, later, empty("sys_commit", month(0))), DatabaseError);
    }
    assert.deepEqual(await kept(), [idOf(1), idOf(2), idOf(3)]);
    // The last one is not there, and counts as empty.
    await askServer(database, empty("sys_commit", old), empty("sys_commit", month(-60)));
    assert.deepEqual(await kept(), [idOf(2), idOf(3)]);
  });

  test(`${engine}: (S) S-049 one month of a table goes in a night, so a wrong setting does not take a year at once`, async (t) => {
    const database = await madeDatabase(t, engine);
    const days = [-9, -8, -7, -6, -5, -4].map(month);
    for (const [index, day] of days.entries()) {
      await askServer(database, add("sys_commit", day), commit(idOf(index + 1), zoned(`${day} 12:00:00`)));
    }
    const emptied = async (day = "") => askServer(database, empty("sys_commit", day)).then(() => "gone", codeOfCause);
    const count = async () => Number((await askServer(database, "SELECT COUNT(*) AS n FROM sys_commit"))[0]?.["n"]);
    const tooSoon = engine === "postgres" ? "55000" : 45020;

    // Somebody reads for long, such as a backup. Nothing goes, and that does not count.
    const pool = await openPool({ ...database, max: 1 });
    await pool.use(async ({ query }) => {
      await query(engine === "postgres" ? "BEGIN" : "START TRANSACTION", []);
      await query("SELECT COUNT(*) FROM sys_commit", []);
      assert.equal(await emptied(days[0]), engine === "postgres" ? "55P03" : 1205);
      await query("COMMIT", []);
    });
    await pool.close();
    assert.equal(await count(), 6);

    // Six servers at once, each with another month and without a transaction of its own.
    const all = await Promise.all(days.map(emptied));
    assert.deepEqual(all.toSorted(), ["gone", ...Array.from({ length: 5 }, () => tooSoon)].toSorted());
    const next = days[all.findIndex((said) => said !== "gone")];
    assert.deepEqual([await emptied(next), await count()], [tooSoon, 5]);
    if (engine === "mariadb") {
      // There, whoever calls can set the clock of the connection: back, so that the last month seems to go in the future.
      const past = `SET SESSION timestamp = ${Date.now() / 1000 - 2 * 24 * 3600}`;
      await assert.rejects(askServer(database, past, empty("sys_commit", String(next))), DatabaseError);
      assert.equal(await count(), 5);
    }
    // Of a clock that was wrong.
    await askServer(database, "UPDATE sys_emptied SET at = '2099-01-01 00:00:00'");
    assert.deepEqual([await emptied(next), await count()], ["gone", 4]);
  });

  test(`${engine}: S-049 a run takes old months away only if they are empty, so no history goes with them`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, [[realCollection(app("col_ticket"), "ticket", [])], {}]);
    assert.ok((await expand({ database, history })).ok);
    const [empties, filled, young] = [month(-16), month(-15), month(-3)];
    await askServer(database, ...[empties, filled, young].map((day) => add("sys_commit", day)));
    await askServer(database, commit(one, zoned(`${filled} 12:00:00`)));
    assert.ok((await expand({ database, history, historyDays: 400 })).ok);
    const rows = await rowsIn(database, "sys_commit");
    assert.deepEqual(
      [empties, filled, young].map((day) => rows[partOf(day)]),
      [undefined, 1, 0],
    );
  });

  test(`${engine}: (S) S-049 what is older than the app keeps leaves the database, a month a night, and nothing younger does`, async (t) => {
    const database = await madeDatabase(t, engine);
    const name = (word: string) => (engine === "postgres" ? `"${word}"` : `\`${word}\``);
    const [older, old, recent, now] = [month(-16), month(-15), month(-5), month(0)];
    const [first, second, third, living] = [idOf(1), idOf(2), idOf(3), idOf(4)];
    /** The third one is kept by its last change alone. */
    const changes = [
      { record: first, version: 1, day: older },
      { record: second, version: 1, day: old },
      { record: third, version: 1, day: old },
      { record: third, version: 2, day: recent },
      { record: living, version: 1, day: now },
    ];
    for (const { record, version, day } of changes) {
      const at = zoned(`${day} 12:00:00`);
      const key = `'${acme}', '${record}', ${version}, '${at}'`;
      await askServer(
        database,
        ...["sys_commit", "sys_change", "sys_change_values"].map((table) => add(table, day)),
        commit(record, at),
        `INSERT INTO sys_change (workspace_id, record, version, at, ${name("commit")}, part, collection, kind, fields)
         VALUES (${key}, '${record}', 0, 'app.col_ticket', 'update', '[]')`,
        `INSERT INTO sys_change_values (workspace_id, record, version, at, ${name("values")}) VALUES (${key}, '{}')`,
      );
    }
    const record = (id: string, state: string, end: string) =>
      `INSERT INTO sys_record (workspace_id, id, collection, state, ended_at)
       VALUES ('${acme}', '${id}', 'app.col_ticket', '${state}', ${end})`;
    const [endedFirst, endedLater] = [older, old].map((day) => `'${zoned(`${day} 12:00:00`)}'`);
    await askServer(
      database,
      record(first, "gone", String(endedFirst)),
      ...[second, third].map((id) => record(id, "gone", String(endedLater))),
      record(living, "live", "NULL"),
    );

    const night = async () => {
      const server = await openDatabase(database);
      const never = new AbortController().signal;
      return emptyOldMonths(server, { entries: 400, values: 90 }, [], never).finally(() => server.close());
    };
    const left = async () => ({
      entries: await monthsWithRows(database, "sys_change"),
      values: await monthsWithRows(database, "sys_change_values"),
      ids: (await askServer(database, "SELECT id FROM sys_record ORDER BY id")).map(({ id }) => id),
    });
    const { waiting } = await night();
    assert.deepEqual(waiting, [
      { table: "sys_change_values", month: partOf(old) },
      { table: "sys_change_values", month: partOf(recent) },
      { table: "sys_change", month: partOf(old) },
      { table: "sys_commit", month: partOf(old) },
    ]);
    // The ID of the first record is free. Of the others, somebody could still read the history.
    assert.deepEqual(await left(), {
      entries: [old, recent, now].map(partOf),
      values: [old, recent, now].map(partOf),
      ids: [second, third, living],
    });
    // The app starts again and again, on several servers. The next month goes a day later, and not before.
    const afterFirst = await left();
    await Promise.all([night(), night(), night()]);
    assert.deepEqual(await left(), afterFirst);
    for (let day = 0; day < 2; day += 1) {
      await askServer(database, "UPDATE sys_emptied SET at = '2026-01-01 00:00:00'");
      await Promise.all([night(), night(), night()]);
    }
    assert.deepEqual((await night()).waiting, []);
    assert.deepEqual(await left(), {
      entries: [recent, now].map(partOf),
      values: [partOf(now)],
      ids: [third, living],
    });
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
}
