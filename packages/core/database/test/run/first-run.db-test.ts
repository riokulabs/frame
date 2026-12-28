import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field, Ref } from "@unpublished/schema";
import { type Database, openDatabase } from "../../src/connect/connect.ts";
import { formTables } from "../../src/run/journal.ts";
import { announce, contract, expand, fits, fitsWhole, listFits } from "../../src/run/run.ts";
import { createStatements, quoted } from "../../src/tables/tables.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { answer, as } from "../support/contracting.ts";
import { emptyDatabase, engines, onceOf } from "../support/empty-database.ts";
import {
  expected,
  historyOf,
  letLeaseEnd,
  journalOn as lines,
  namesOf,
  outcomeOf,
  type Plan,
} from "../support/history.ts";
import { mortal } from "../support/mortal.ts";
import { idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const once = onceOf(test);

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

  once(`${engine}: RFC 19 rule 27: the database of another app stays as it is`, async (t) => {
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

  test(`${engine}: S-076.3 a database that this version does not understand is refused by all, and stays as it is`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, [[team], {}]);
    const [name = ""] = namesOf(history);
    const run = { database, history };
    const form = async () =>
      (await askServer(database, "SELECT begun, expanded, oldest FROM sys_form")).map((row) =>
        Object.values(row).map(Number),
      );
    /** What a server hears that starts, and then `expand` and `contract`. */
    const heard = async () => {
      const server = await as(
        database,
        async (one) => (await announce(one, history, idOf(1))) ?? (await fits(one, history)),
      );
      return [server?.code ?? "fits", ...(await outcomeOf(contract(run))), ...(await outcomeOf(expand(run)))];
    };
    const set = (values: string) => askServer(database, `UPDATE sys_form SET ${values}`);

    assert.equal(await answer(database, history), "migration.not_applied", "an empty database");
    const [make = ""] = createStatements(engine, formTables(engine));
    await askServer(database, make);
    assert.equal(await answer(database, history), "migration.not_applied", "a first run was killed before the row");
    assert.deepEqual(await outcomeOf(expand(run)), [name]);
    assert.deepEqual(await form(), [[1, 1, 1]]);
    assert.deepEqual(await heard(), ["fits"]);
    await askServer(database, "DELETE FROM sys_process");

    const old = "migration.release_too_old";
    const strange = "migration.unknown_version";
    const cases: readonly (readonly [is: string, change: () => Promise<unknown>, heard: readonly string[]])[] = [
      ["contracted for a newer version", () => set("begun = 2, expanded = 2, oldest = 2"), [old, old, old]],
      ["expanded for a newer version", () => set("oldest = 1"), ["fits", old, old]],
      ["without the row", () => askServer(database, "DELETE FROM sys_form"), [strange, strange, strange]],
      ["half a restore", () => askServer(database, "DROP TABLE sys_form"), [strange, strange, strange]],
    ];
    for (const [is, change, expects] of cases) {
      await change();
      const look = async () => [await tablesOnServer(database), await lines(database)];
      const before = await look();
      assert.deepEqual(await heard(), expects, is);
      assert.deepEqual(await look(), before, is);
      // Whoever only wants a new key for tokens asks this, and nothing else.
      const list = await as(database, (one) => listFits(one, undefined));
      assert.equal(list?.code ?? "fits", expects[0], is);
      const wrote = await askServer(database, "SELECT id FROM sys_process");
      assert.equal(wrote.length, expects[0] === "fits" ? 1 : 0, is);
      await askServer(database, "DELETE FROM sys_process");
    }
  });

  test(`${engine}: S-076.3 a restore that was cut behind the journal does not start, and names what is missing`, async (t) => {
    let app: Database | undefined;
    t.after(() => app?.close()); // Before the database is made, because nobody may be connected when it is dropped.
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, ...plans.slice(0, 1));
    assert.ok((await expand({ database, history })).ok);
    app = await openDatabase(database);
    assert.equal(await fitsWhole(app, history), undefined);
    // MariaDB brings back one table after another. PostgreSQL brings back all records first, and then the keys, foreign keys last.
    const { cut, places } = {
      mariadb: {
        cut: ["SET foreign_key_checks = 0", "DROP TABLE ticket", "DROP TABLE team"],
        places: ["table team", "table ticket"],
      },
      postgres: {
        cut: [
          "ALTER TABLE ticket DROP CONSTRAINT sys_fk_ticket_8b8d0cd1b8",
          "ALTER TABLE team DROP CONSTRAINT sys_uq_team_4ced5b9b37",
        ],
        places: ["key sys_uq_team_4ced5b9b37 of the table team", "key sys_fk_ticket_8b8d0cd1b8 of the table ticket"],
      },
    }[engine];
    await askServer(database, ...cut);
    const problem = await fitsWhole(app, history);
    assert.equal(problem?.code, "migration.parts_missing");
    assert.match(problem.message, /and 2 tables or keys that they made are missing\.$/u);
    assert.deepEqual(
      problem.where.map((one) => "place" in one && one.place),
      places,
    );
  });

  test(`${engine}: S-076.3 a first run that is killed is never taken for half a restore, and goes on`, async (t) => {
    const database = await emptyDatabase(t, engine);
    const history = await historyOf(t, [[team], {}]);
    for (const [at, when] of [
      ["sys_form", "after"],
      ["sys_directory", "before"],
      ["sys_workspace", "after"],
      ["team", "after"],
    ] as const) {
      const { options } = await mortal(t, database, { at: `TABLE ${quoted(engine, at)}`, when });
      await assert.rejects(expand({ database: options, history }), { code: "database.unavailable" }, at);
      assert.equal(await answer(database, history), "migration.not_applied", at);
      const rows = await askServer(database, "SELECT 1 FROM sys_form");
      assert.equal(rows.length, at === "sys_form" ? 0 : 1, at);
      if (at !== "sys_form") {
        await askServer(database, letLeaseEnd);
      }
    }
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history));
    assert.equal(await answer(database, history), "fits");
    assert.deepEqual(await tablesOnServer(database), await expected(t, engine, [team]));
  });
}
