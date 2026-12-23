import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import type { Field, Ref } from "@unpublished/schema";
import { openPool } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { onServer } from "../../src/run/journal.ts";
import { expand, tryTables } from "../../src/run/run.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import {
  expected,
  forged,
  historyOf,
  letLeaseEnd,
  journalOn as lines,
  namesOf,
  outcomeOf,
  type Plan,
} from "../support/history.ts";
import { askServer, goesAwayAt, tablesOnServer } from "../support/tables-on-server.ts";

const text = (ref: Ref, name: string, rest = {}): Field => ({
  ...{ ...ref, name, type: "string", max: 200, required: false, unique: false },
  ...rest,
});
const link = (ref: Ref, name: string, target: Ref): Field => ({
  ...{ ...ref, name, type: "relation", target, global: false, onDelete: "restrict", required: false, unique: false },
});
const team = realCollection(app("col_team"), "team", [text(app("fld_name"), "name", { unique: true })]);
const ticketWith = (name: string) =>
  realCollection(app("col_ticket"), "ticket", [
    text(app("fld_subject"), name, { required: true, default: "it's" }),
    link(app("fld_team"), "team", app("col_team")),
  ]);
const survey = realCollection(csat("col_survey"), "csat.survey", [
  link(csat("fld_ticket"), "ticket", app("col_ticket")),
]);
const byExample = { csat: "@example/csat" };

/** The second renames a field and the third disables the plugin. */
const plans: readonly Plan[] = [
  [[ticketWith("subject"), team, survey], byExample],
  [[ticketWith("title"), team, survey], byExample],
  [[ticketWith("title"), team], {}],
];

const noteTable = ["CREATE TABLE note (a int)", "INSERT INTO note VALUES (7)"];

for (const engine of engines) {
  const quote = engine === "postgres" ? '"' : "`";

  test(`${engine}: RFC 19 rule 29: an empty database gets all tables, and a second run does nothing`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, ...plans.slice(0, 2));
    assert.deepEqual(await expand({ database, history }), { ok: true, done: namesOf(history) });
    const made = await tablesOnServer(database);
    assert.deepEqual(made, await expected(t, engine, [ticketWith("subject"), team, survey]));
    const before = await lines(database);
    for (const name of namesOf(history)) {
      for (const part of ["expand", "contract"]) {
        for (const step of ["begin", "end"]) {
          assert.ok(before.some((one) => one.name === name && one.part === part && one.step === step && one.finished));
        }
      }
    }
    assert.equal(
      before.every(({ finished }) => Boolean(finished)),
      true,
    );
    assert.deepEqual(await expand({ database, history }), { ok: true, done: [] });
    assert.deepEqual(await tablesOnServer(database), made);
    assert.deepEqual(await lines(database), before);
  });

  test(`${engine}: RFC 19 rule 29: a plugin that is disabled has its table, without foreign keys`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, ...plans);
    assert.equal(history.finished.at(-1)?.migration.hidden.length, 1);
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history));
    const right = await expected(t, engine, [ticketWith("subject"), team, survey], "csat__survey");
    assert.ok(right.csat__survey, Object.keys(right).join());
    assert.deepEqual(await tablesOnServer(database), right);
  });

  test(`${engine}: RFC 19 rules 20 and 61: a first run that was killed goes on, with the model it began with`, async (t) => {
    const history = await historyOf(t, ...plans.slice(0, 1));
    const longer = await historyOf(t, ...plans.slice(0, 2));
    const withMore = { finished: [...history.finished, ...longer.finished.slice(1)] };
    const right = await expected(t, engine, [ticketWith("subject"), team, survey]);
    const adding = `ALTER TABLE ${quote}ticket${quote} ADD CONSTRAINT`;
    const cuts: [word: string, isHeard: boolean][] = [
      [`CREATE TABLE ${quote}ticket`, false],
      [`CREATE TABLE ${quote}ticket`, true],
      [`CREATE INDEX ${quote}sys_ix_ticket`, false],
      [`CREATE INDEX ${quote}sys_ix_ticket`, true],
      [`CREATE TABLE ${quote}sys_member`, true],
      [adding, false],
      [adding, true],
    ];
    for (const [word, isHeard] of cuts) {
      const database = await emptyDatabase(t, engine);
      const away = await goesAwayAt(t, database, word, isHeard);
      await assert.rejects(expand({ database: away, history }), { code: "database.unavailable" }, word);
      assert.deepEqual(await outcomeOf(expand({ database, history })), ["migration.running"], word);
      await askServer(database, letLeaseEnd);
      // Then the later one follows, which only renames.
      assert.deepEqual(await outcomeOf(expand({ database, history: withMore })), namesOf(withMore), word);
      assert.deepEqual(await tablesOnServer(database), right, word);
      assert.deepEqual(await outcomeOf(expand({ database, history: withMore })), [], word);
    }
  });

  test(`${engine}: RFC 35: the tables of the workspaces are there before the first one of a collection`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, ...plans.slice(0, 1));
    const away = await goesAwayAt(t, database, `CREATE TABLE ${quote}csat__survey`, false);
    await assert.rejects(expand({ database: away, history }), { code: "database.unavailable" });
    const names = Object.keys(await tablesOnServer(database));
    const ofRuns = ["sys_migration", "sys_migration_lease", "sys_process"];
    assert.deepEqual(names.sort(), ["sys_directory", ...ofRuns, "sys_workspace"]);
  });

  test(`${engine}: RFC 19 rule 23: a table made by hand is found before the first one is made`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const note = realCollection(app("col_note"), "note", []);
    const history = await historyOf(t, [[team, ticketWith("subject"), note], {}]);
    await askServer(database, ...noteTable);
    const outcome = await expand({ database, history });
    assert.ok(!outcome.ok);
    assert.deepEqual(
      outcome.problems.map(({ code, where }) => ({ code, where })),
      [{ code: "migration.unknown_table", where: [{ place: "table note" }] }],
    );
    const names = Object.keys(await tablesOnServer(database));
    assert.deepEqual(names, ["note", "sys_migration", "sys_migration_lease", "sys_process"]);
    assert.deepEqual(await askServer(database, "SELECT a FROM note"), [{ a: 7 }]);
    // Nothing began, so it still counts as a first run.
    assert.deepEqual(await lines(database), []);
    await askServer(database, "DROP TABLE note");
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history));
  });

  test(`${engine}: RFC 19 rule 27: the database of another app stays as it is`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const other = await historyOf(t, [[team], {}]);
    assert.deepEqual(await outcomeOf(expand({ database, history: other })), namesOf(other));
    await askServer(database, ...noteTable);
    const look = async () => [
      await tablesOnServer(database),
      await lines(database),
      await askServer(database, "SELECT holder FROM sys_migration_lease"),
      await askServer(database, "SELECT a FROM note"),
    ];
    const before = await look();
    const history = await historyOf(t, ...plans);
    assert.deepEqual(await outcomeOf(expand({ database, history })), ["migration.changed"]);
    assert.deepEqual(await look(), before);
  });

  test(`${engine}: RFC 19 rule 57: a history that is not as reading gives it changes nothing`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const { finished } = await historyOf(t, ...plans.slice(0, 2));
    const [first, second] = finished;
    assert.ok(first && second);
    const removing = await historyOf(
      t,
      [[team, ticketWith("subject")], {}],
      [[team], {}, { confirm: [{ collection: app("col_ticket"), change: "remove" }] }],
    );
    const adopting = await historyOf(
      t,
      [[team, survey, ticketWith("subject")], byExample],
      [[team, survey, ticketWith("subject")], { csat: "@other/csat" }, { adopt: [{ key: "csat", to: "@other/csat" }] }],
    );
    const onlyFirst = { finished: [first] };
    const cases: [History, string][] = [
      [{ finished: [{ ...first, migration: { ...first.migration, hash: "sha256:0" } }] }, "migration.changed"],
      [{ finished: [second] }, "migration.wrong_start"],
      [{ finished: [first, second, { ...second, name: "20270101000000-again" }] }, "migration.wrong_start"],
      [forged(onlyFirst, (all) => all.replaceAll('"team"', '"x\\"; DROP TABLE \\"note"')), "migration.invalid_file"],
      [forged(removing, (all) => all.replace('"confirmed":true', '"confirmed":false')), "migration.confirm_loss"],
      [forged(adopting, (all) => all.replace('"confirmed":true', '"confirmed":false')), "migration.confirm_package"],
    ];
    await askServer(database, ...noteTable);
    for (const [history, code] of cases) {
      const found = await outcomeOf(expand({ database, history }));
      assert.deepEqual([...new Set(found)], [code]);
      assert.deepEqual(Object.keys(await tablesOnServer(database)), ["note"], code);
    }
    // What a file says about its cost is no reason to refuse it, and decides nothing.
    const cheap = forged(onlyFirst, (all) =>
      all.replaceAll('"runs":["expand"]', '"runs":[]').replaceAll('"instant"', '"every-record"'),
    );
    assert.deepEqual(await outcomeOf(expand({ database, history: cheap })), [first.name]);
    const { note: _, ...made } = await tablesOnServer(database);
    assert.deepEqual(made, await expected(t, engine, [ticketWith("subject"), team, survey]));
  });

  test(`${engine}: RFC 19 rule 15: an account that may not change tables is refused before the first step`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, ...plans);
    const user = `reader_${randomBytes(4).toString("hex")}`;
    const secret = database.password?.reveal() ?? "";
    const [make, drop] =
      engine === "postgres"
        ? [[`CREATE ROLE ${user} LOGIN PASSWORD '${secret}'`], `DROP ROLE ${user}`]
        : [
            [`CREATE USER ${user}@'%' IDENTIFIED BY '${secret}'`, `GRANT SELECT ON ${database.name}.* TO ${user}@'%'`],
            `DROP USER ${user}@'%'`,
          ];
    await askServer(database, ...make);
    try {
      const refused = await outcomeOf(expand({ database: { ...database, user }, history }));
      assert.deepEqual(refused, ["migration.not_allowed"]);
      assert.deepEqual(await tablesOnServer(database), {});
    } finally {
      await askServer(database, drop);
    }
  });

  test(`${engine}: RFC 19 rule 15: trying out never touches a table that is there`, async (t) => {
    const database = await emptyDatabase(t, engine);
    // One that a killed run left, or that somebody made.
    await askServer(database, "CREATE TABLE sys_try_0123456789 (a int)", "INSERT INTO sys_try_0123456789 VALUES (7)");
    const names = ["sys_try_0123456789", "sys_try_0123456789", "sys_try_aaaaaaaaaa"];
    const pool = await openPool({ ...database, max: 1 });
    try {
      await onServer(pool, engine, (query) => tryTables(query, engine, () => names.shift() ?? assert.fail()));
    } finally {
      await pool.close();
    }
    assert.deepEqual(names, []);
    assert.deepEqual(Object.keys(await tablesOnServer(database)), ["sys_try_0123456789"]);
    assert.deepEqual(await askServer(database, "SELECT a FROM sys_try_0123456789"), [{ a: 7 }]);
    const history = await historyOf(t, ...plans.slice(0, 1));
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history));
  });
}
