// RFC 18 rules 14 and 19: a name belongs for good to what had it first.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field } from "@unpublished/schema";
import { namesInUse, storedNames } from "../../src/plan/names.ts";
import { app, collection, csat, modelOf } from "../fixtures/helpdesk-model.ts";

const text = (id: string, name: string): Field => ({ ...app(id), name, type: "text", required: false });
const relation = (id: string, name: string): Field => ({
  ...{ ...app(id), name, type: "relation", target: { owner: "core", id: "col_member" }, global: false },
  ...{ onDelete: "restrict", required: false, unique: false },
});
const several = (id: string, name: string): Field => ({
  ...{ ...app(id), name, type: "relation", many: true, target: { owner: "core", id: "col_member" }, global: false },
  onDelete: "restrict",
});
const ticketOf = (...fields: Field[]) => collection(app("col_ticket"), "ticket", fields);
const past = (...migrations: Collection[][]) => ({
  finished: migrations.map((collections, index) => ({
    name: `2026122210300${index}-step`,
    migration: { model: modelOf(...collections), hidden: [] },
  })),
});
const subject = text("fld_subject", "subject");
const title = text("fld_subject", "title");

const problem = (place: string, message: string) => ({
  code: "migration.name_in_use",
  message,
  where: [{ place }],
  fix: "Choose another name.",
});
const idProblem = (place: string, message: string) => ({
  ...problem(place, message),
  fix: "Give it a new ID, and a name that nothing had before.",
});

const booking = (...entries: string[]): Collection => ({
  ...collection(app("col_booking"), "booking", [relation("fld_who", "who")]),
  ...(entries.length > 0 && { takes: entries.map((id) => ({ id, thing: app("fld_who") })) }),
});
const entryProblem = (name: string) => ({
  ...problem(
    `${name}: takes: tak_seat`,
    "The ID tak_seat belonged to an entry of `takes` in booking that was removed before.",
  ),
  fix: "Give it a new ID.",
});

/** [what happens, the finished migrations, the new model, what is wrong] */
const cases: [string, Collection[][], Collection[], object[]][] = [
  [
    "a field with several links takes the name of a removed one, whose links are in the table of this name",
    [[ticketOf(several("fld_old", "devices"))]],
    [ticketOf(several("fld_new", "devices"))],
    [problem("ticket: fields: devices", "The name devices belonged to the field fld_old of ticket before.")],
  ],
  ["the first migration", [], [ticketOf(subject)], []],
  ["a new field with a new name", [[ticketOf(subject)]], [ticketOf(subject, text("fld_b", "body"))], []],
  [
    "a new field takes the name of one that is renamed in the same plan",
    [[ticketOf(subject)]],
    [ticketOf(title, text("fld_b", "subject"))],
    [problem("ticket: fields: subject", "The name subject belonged to the field fld_subject of ticket before.")],
  ],
  [
    "a new field takes the name of one that was removed two migrations ago",
    [[ticketOf(subject)], [ticketOf()], [ticketOf(text("fld_c", "other"))]],
    [ticketOf(text("fld_c", "other"), text("fld_b", "subject"))],
    [problem("ticket: fields: subject", "The name subject belonged to the field fld_subject of ticket before.")],
  ],
  [
    "a field that is there already takes a used name",
    [[ticketOf(subject, text("fld_b", "body"))], [ticketOf(title, text("fld_b", "body"))]],
    [ticketOf(title, text("fld_b", "subject"))],
    [problem("ticket: fields: subject", "The name subject belonged to the field fld_subject of ticket before.")],
  ],
  ["a field is renamed back", [[ticketOf(subject)], [ticketOf(title)]], [ticketOf(subject)], []],
  [
    "model A, then B, then A again: the field that went cannot come back",
    [[ticketOf(subject)], [ticketOf()]],
    [ticketOf(subject)],
    [idProblem("ticket: fields: subject", "The ID fld_subject belonged to a field of ticket that was removed before.")],
  ],
  [
    "the ID of a removed field under a new name",
    [[ticketOf(subject)], [ticketOf()]],
    [ticketOf(title)],
    [idProblem("ticket: fields: title", "The ID fld_subject belonged to a field of ticket that was removed before.")],
  ],
  [
    "teamId after the relation team",
    [[ticketOf(relation("fld_team", "team"))]],
    [ticketOf(text("fld_team_id", "teamId"))],
    [
      problem(
        "ticket: fields: teamId",
        "The column team_id, which the field teamId of ticket needs, belongs to the field fld_team, once called team.",
      ),
    ],
  ],
  [
    "teamId, when the relation team has another name by now",
    [[ticketOf(relation("fld_team", "team"))], [ticketOf(relation("fld_team", "group"))]],
    [ticketOf(relation("fld_team", "group"), text("fld_team_id", "teamId"))],
    [
      problem(
        "ticket: fields: teamId",
        "The column team_id, which the field teamId of ticket needs, belongs to the field fld_team, once called team.",
      ),
    ],
  ],
  [
    "groupId, because the renamed relation still has the column team_id",
    [[ticketOf(relation("fld_team", "team"))], [ticketOf(relation("fld_team", "group"))]],
    [ticketOf(relation("fld_team", "group"), text("fld_group_id", "groupId"))],
    [],
  ],
  [
    "the same name in another collection",
    [[ticketOf(subject)]],
    [ticketOf(title), collection(app("col_note"), "note", [text("fld_n", "subject")])],
    [],
  ],
  [
    "a new collection takes a used name",
    [[ticketOf(subject)], []],
    [collection(app("col_other"), "ticket", [text("fld_n", "subject")])],
    [problem("ticket", "The name ticket belonged to the collection col_ticket before.")],
  ],
  [
    "a removed collection comes back",
    [[ticketOf(subject)], []],
    [ticketOf(subject)],
    [idProblem("ticket", "The ID col_ticket belonged to a collection that was removed before.")],
  ],
  ["an entry of `takes` stays where it is", [[booking()], [booking("tak_seat")]], [booking("tak_seat")], []],
  [
    "(S) an entry of `takes` moves to another collection",
    [[booking("tak_seat")]],
    [booking(), { ...booking("tak_seat"), ...app("col_loan"), name: "loan" }],
    [entryProblem("loan")],
  ],
  [
    "(S) an entry of `takes` that was removed comes back",
    [[booking("tak_seat")], [booking()]],
    [booking("tak_seat")],
    [entryProblem("booking")],
  ],
];
for (const [what, finished, next, problems] of cases) {
  test(`rule 14: ${what}`, () => {
    assert.deepEqual(namesInUse(past(...finished), modelOf(...next)), problems);
  });
}

test("rule 14: what a disabled plugin has is neither new nor gone", () => {
  const survey = collection(csat("col_survey"), "csat.survey", [{ ...subject, ...csat("fld_note") }]);
  const [first] = past([survey]).finished;
  assert.ok(first);
  const hidden = { name: "20261222103001-off", migration: { model: modelOf(), hidden: [survey] } };
  assert.deepEqual(namesInUse({ finished: [first, hidden] }, modelOf(survey)), []);
});

test("rule 19: the stored name is the first one, also after two renames", () => {
  const third = { ...ticketOf(text("fld_subject", "headline"), text("fld_b", "body")), name: "case" };
  const names = storedNames(past([ticketOf(subject)], [ticketOf(title)], [third]));
  assert.equal(names(app("col_ticket")), "ticket");
  assert.equal(names(app("col_ticket"), app("fld_subject")), "subject");
  assert.equal(names(app("col_ticket"), app("fld_b")), "body");
  assert.equal(names(app("col_ticket"), app("fld_new")), undefined);
  assert.equal(names(csat("col_ticket")), undefined);
});
