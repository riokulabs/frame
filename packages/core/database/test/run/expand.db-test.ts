// RFC 19: expanding tables that hold records.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field, Ref } from "@unpublished/schema";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import type { Answers, History } from "../../src/plan/plan.ts";
import { expand } from "../../src/run/run.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { engines } from "../support/empty-database.ts";
import { expected, journalOn, namesOf, outcomeOf, start, withSameKeys } from "../support/history.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { tablesOnServer } from "../support/tables-on-server.ts";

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
}
