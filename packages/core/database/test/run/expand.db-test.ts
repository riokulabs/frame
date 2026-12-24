// RFC 19: expanding tables that hold records.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field, Ref } from "@unpublished/schema";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import type { Answers, History } from "../../src/plan/plan.ts";
import { expand } from "../../src/run/run.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { expected, forged, historyOf, journalOn, namesOf, outcomeOf, start, withSameKeys } from "../support/history.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const loose = { required: false, unique: false } as const;
const text = (id: string, name: string, rest = {}): Field => ({
  ...{ ...app(id), name, type: "string", max: 100, ...loose },
  ...rest,
});
const link = (ref: Ref, name: string, target: Ref, rest = {}): Field => ({
  ...{ ...ref, name, type: "relation", target, global: false, onDelete: "restrict", ...loose },
  ...rest,
});
const flag = (value: string): Field => ({
  ...{ ...app("fld_flag"), name: "flag", type: "enum", options: ["low", "high"], default: value },
  ...{ required: true, unique: false },
});
const due: Field = { ...app("fld_due"), name: "dueAt", type: "datetime", ...loose };
const price: Field = { ...app("fld_price"), name: "price", type: "money", required: false };
const owner = link(app("fld_owner"), "owner", app("col_team"));
const team = realCollection(app("col_team"), "team", [text("fld_name", "name")]);
const ticket = (fields: Field[], ...indexes: string[]) =>
  realCollection(app("col_ticket"), "ticket", fields, { indexes: indexes.map((id) => [{ field: app(id) }]) });
const toTicket = link(app("fld_ticket"), "ticket", app("col_ticket"));
const note = realCollection(app("col_note"), "note", [text("fld_text", "text", { required: true }), toTicket]);
const tag = realCollection(app("col_tag"), "tag", [toTicket]);
const survey = realCollection(csat("col_survey"), "csat.survey", [
  link(csat("fld_ticket"), "ticket", app("col_ticket")),
]);
const removed = (collection: string, field?: string): Answers => ({
  confirm: [{ collection: app(collection), ...(field === undefined ? {} : { field: app(field) }), change: "remove" }],
});

/** Runs `expand`, and sees that it says `code` and changes neither a table nor the journal. */
async function refused(database: DatabaseOptions, history: History, code: string) {
  const look = async () => [await tablesOnServer(database), await journalOn(database)];
  const before = await look();
  const outcome = await expand({ database, history });
  assert.ok(!outcome.ok, "it was not refused");
  assert.deepEqual([...new Set(outcome.problems.map((one) => one.code))], [code]);
  assert.deepEqual(await look(), before);
  return outcome.problems;
}

for (const engine of engines) {
  test(`${engine}: RFC 19 rule 2: each change reaches tables with records, and no value of them changes`, async (t) => {
    const group = (unique: boolean) => link(app("fld_group"), "group", app("col_team"), { unique });
    const code = (unique: boolean) => text("fld_code", "code", { unique });
    const subject = (required: boolean) => text("fld_subject", "subject", { required });
    const memo = (required: boolean) => text("fld_memo", "memo", { required });
    const answers = {
      confirm: [...(removed("col_ticket", "fld_memo").confirm ?? []), ...(removed("col_note").confirm ?? [])],
    };
    const { database, history, add, all } = await start(
      t,
      engine,
      [
        [
          team,
          note,
          survey,
          ticket([subject(true), code(true), memo(true), group(true), price, flag("low")], "fld_subject"),
        ],
        { csat: "@example/csat" },
      ],
      [
        [team, tag, ticket([subject(false), code(false), group(false), price, flag("high"), due, owner], "fld_flag")],
        {},
        answers,
      ],
    );
    for (const workspace of [acme, birch]) {
      await add("team", workspace, 1, { name: "Blue" });
      const values = {
        subject: "it's",
        code: "A1",
        memo: "old",
        group_id: idOf(1),
        price_amount: 7,
        price_currency: "EUR",
      };
      await add("ticket", workspace, 1, { ...values, flag: "high" });
      await add("ticket", workspace, 2, { subject: "", memo: " " });
      await add("note", workspace, 1, { text: "a", ticket_id: idOf(1) });
      await add("csat__survey", workspace, 1, { ticket_id: idOf(2) });
    }
    const tables = ["team", "ticket", "note", "csat__survey"];
    const before = await Promise.all(tables.map(all));
    assert.deepEqual(
      before.map(({ length }) => length),
      [2, 4, 2, 2],
    );

    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));

    // The new columns are empty in every old record, also the one with a default elsewhere.
    const empty = { due_at: null, owner_id: null };
    const right = before.map((rows, index) => (index === 1 ? rows.map((row) => ({ ...row, ...empty })) : rows));
    assert.deepEqual(await Promise.all(tables.map(all)), right);
    const between = ticket(
      [subject(false), code(false), memo(false), group(false), price, flag("high"), due, owner],
      ...["fld_subject", "fld_flag"],
    );
    assert.deepEqual(
      withSameKeys(await tablesOnServer(database)),
      await expected(t, engine, [team, note, survey, tag, between], "note", "csat__survey"),
    );
    const journal = await journalOn(database);
    assert.deepEqual(await outcomeOf(expand({ database, history })), []);
    assert.deepEqual(await journalOn(database), journal);
  });

  test(`${engine}: RFC 19 rule 3: a new field with a default is empty in the records that are there`, async (t) => {
    const level: Field = {
      ...{ ...app("fld_level"), name: "level", type: "enum", options: ["one", "two"], default: "two" },
      ...loose,
    };
    const { database, history, add, all } = await start(t, engine, [[ticket([due])], {}], [[ticket([due, level])], {}]);
    await add("ticket", acme, 1);
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    await add("ticket", acme, 2);
    assert.deepEqual(
      (await all("ticket")).map((row) => row.level),
      [null, "two"],
    );
  });

  test(`${engine}: RFC 28 rules 7, 10 and 15: the first text of old records brings its table for folded forms`, async (t) => {
    const place = text("fld_place", "place", { default: "Berlin" });
    const first = ticket([price, text("fld_subject", "subject"), place], "fld_subject");
    const last = ticket([price, text("fld_subject", "subject", { default: "none" }), place], "fld_subject");
    const { database, history, add, all } = await start(
      t,
      engine,
      [[ticket([price])], {}],
      [[first], {}],
      [[last], {}],
    );
    await add("ticket", acme, 1);
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    assert.deepEqual(withSameKeys(await tablesOnServer(database)), await expected(t, engine, [last]));
    // The release from before both leaves out the two texts, and no column fills them.
    await add("ticket", acme, 2);
    assert.deepEqual(
      (await all("ticket")).map((row) => [row.subject, row.place]),
      [
        [null, null],
        [null, null],
      ],
    );
    const folds = "sys_fold1_ticket_9d63f9365f";
    await askServer(
      database,
      `INSERT INTO ${folds} (workspace_id, id, subject) VALUES ('${acme}', '${idOf(1)}', 'a'), ('${acme}', '${idOf(2)}', 'b')`,
      `DELETE FROM ticket WHERE id = '${idOf(1)}'`,
    );
    assert.deepEqual(await askServer(database, `SELECT subject, place FROM ${folds}`), [{ subject: "b", place: null }]);
  });

  test(`${engine}: RFC 28 rule 7: a first run keeps the key of the folded forms of a disabled plugin`, async (t) => {
    const withText = realCollection(csat("col_survey"), "csat.survey", [
      ...survey.fields,
      { ...csat("fld_comment"), name: "comment", type: "string", max: 100, ...loose },
    ]);
    const database = await emptyDatabase(t, engine);
    const own = [team, ticket([price])];
    const history = await historyOf(t, [[...own, withText], { csat: "@example/csat" }], [own, {}]);
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history));
    assert.deepEqual(await tablesOnServer(database), await expected(t, engine, [...own, withText], "csat__survey"));
  });

  test(`${engine}: RFC 19 rule 23: a table and a column made by hand are found before the first step`, async (t) => {
    const { database, history, add } = await start(
      t,
      engine,
      [[ticket([price])], {}],
      [[tag, ticket([price, due])], {}],
    );
    await add("ticket", acme, 1);
    await askServer(
      database,
      ...["CREATE TABLE tag (a int)", "INSERT INTO tag VALUES (7)", "ALTER TABLE ticket ADD COLUMN due_at int"],
      "UPDATE ticket SET due_at = 8",
    );
    const problems = await refused(database, history, "migration.unknown_table");
    assert.deepEqual(problems[0]?.where, [{ place: "table tag" }, { place: "column ticket.due_at" }]);
    assert.deepEqual(await askServer(database, "SELECT a FROM tag"), [{ a: 7 }]);
    assert.deepEqual(await askServer(database, "SELECT due_at FROM ticket"), [{ due_at: 8 }]);
    await askServer(database, "DROP TABLE tag", "ALTER TABLE ticket DROP COLUMN due_at");
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
  });

  test(`${engine}: RFC 19 rule 28: what earlier migrations left makes a later one too large`, async (t) => {
    const some = (from: number, to: number): Collection =>
      ticket(Array.from({ length: to - from + 1 }, (_, index) => text(`fld_s${from + index}`, `s${from + index}`)));
    const gone = Array.from({ length: 10 }, (_, index) => ({
      ...{ collection: app("col_ticket"), field: app(`fld_s${index + 1}`), change: "remove" as const },
    }));
    // 20, then 10 of them, then these and 15 new ones: 35 stand there together, and 31 fit.
    const { database, history } = await start(
      t,
      engine,
      [[some(1, 20)], {}],
      [[some(11, 20)], {}, { confirm: gone }],
      [[some(11, 35)], {}],
    );
    const [problem] = await refused(database, history, "migration.too_large");
    assert.deepEqual(problem?.where, [
      { file: `migrations/${history.finished[2]?.name}.json` },
      { place: "ticket: fields" },
    ]);
  });

  test(`${engine}: RFC 19 rule 57: a later migration with a name that is no name sends no statement`, async (t) => {
    const { database, history } = await start(t, engine, [[ticket([price])], {}], [[ticket([price, due])], {}]);
    const evil = forged(history, (all) => all.replaceAll('"dueAt"', '"x\\"; DROP TABLE \\"ticket"'));
    await refused(database, evil, "migration.invalid_file");
  });

  test(`${engine}: RFC 19 rule 2: a fill value cannot be written yet, and is refused before the first step`, async (t) => {
    const { database, history } = await start(
      t,
      engine,
      [[ticket([price])], {}],
      [
        [ticket([price, text("fld_subject", "subject", { required: true })])],
        {},
        { fill: [{ collection: app("col_ticket"), field: app("fld_subject"), value: "none" }] },
      ],
    );
    await refused(database, history, "migration.unsupported_change");
  });

  test(`${engine}: RFC 19 rule 9: a step that the server would do by copying is not done`, {
    skip: engine === "postgres" ? "only MariaDB is told how to do a step" : false,
  }, async (t) => {
    const { database, history, add, all } = await start(
      t,
      engine,
      [[ticket([price])], {}],
      [[ticket([price, due])], {}],
    );
    await add("ticket", acme, 1, { price_amount: 7, price_currency: "EUR" });
    // MariaDB cannot add a column to such a table at once.
    await askServer(database, "ALTER TABLE ticket ROW_FORMAT=COMPRESSED");
    const before = [await tablesOnServer(database), await all("ticket")];
    const outcome = await expand({ database, history });
    assert.ok(!outcome.ok);
    assert.deepEqual(
      outcome.problems.map(({ code, where }) => ({ code, where })),
      [{ code: "migration.too_slow", where: [{ place: "add-column ticket.due_at" }] }],
    );
    assert.deepEqual([await tablesOnServer(database), await all("ticket")], before);
    await askServer(database, "ALTER TABLE ticket ROW_FORMAT=DYNAMIC");
    assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
  });
}
