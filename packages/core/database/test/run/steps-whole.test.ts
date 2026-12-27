// RFC 19 rules 1, 2, 8 and 47: what holds for all steps of a migration together. No server is asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "@unpublished/schema";
import { type Migration, storedNames } from "../../src/plan/plan.ts";
import { stepsOf } from "../../src/run/steps.ts";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";
import { change, code, due, having, link, migrationOf, price, stepsFor, team, ticket } from "../support/steps.ts";

const engines = ["postgres", "mariadb"] as const;
const note = (...fields: Field[]) => collection(app("col_note"), "note", fields);
const memo: Field = { ...app("fld_memo"), name: "memo", type: "text", required: false };
const index = [{ field: app("fld_team") }, { field: app("fld_code") }];
const before = { model: [team, ticket([link, code, memo], [index]), note(memo, price)] };
const after = {
  model: [
    team,
    ticket([change(link, { required: true }), change(code, { unique: true }), due]),
    note(change(memo, { name: "text" })),
    collection(app("col_tag"), "tag", []),
  ],
};
const migration = migrationOf(before, after);

test("rule 47: every step of both parts in its order, under the names that the journal keeps", () => {
  // The hashes are from another program: SHA-256 of the list of RFC 17 rule 19.
  for (const engine of engines) {
    const { expand, contract } = stepsFor(engine, before, migration);
    assert.deepEqual(
      expand.map(({ name }) => name),
      ["create-table tag", "add-column ticket.due_at"],
    );
    assert.deepEqual(
      contract.map(({ name }) => name),
      [
        ...["find-empty ticket.team_id", "find-repeated sys_uq_ticket_bcdd43a103", "require ticket.team_id"],
        ...["add-index sys_uq_ticket_bcdd43a103", "add-index sys_ix_ticket_e3225a6fdd"],
        ...["forget ticket.memo", "forget note.price_amount", "drop-index sys_ix_ticket_fa1b2590f3"],
        ...["drop-column ticket.memo", "drop-column note.price_amount", "drop-column note.price_currency"],
      ],
    );
  }
});

test("rule 8: only what changes is named, and nothing is renamed", () => {
  const known = new Set([
    ...["workspace_id", "id", "version", "edit_version", "created_at", "created_by", "updated_at", "updated_by"],
    ...["ticket", "team_id", "code", "due_at", "memo", "note", "price_amount", "price_currency", "tag"],
    ...["sys_uq_ticket", "sys_ix_ticket", "sys_pk_tag", "sys_ck_ticket"],
  ]);
  for (const engine of engines) {
    const { expand, contract } = stepsFor(engine, before, migration);
    const text = [...expand, ...contract].flatMap((step) => ("sql" in step ? step.sql : [])).join("\n");
    const names = [...text.matchAll(/["`](\w+)["`]/g)].map(([, name = ""]) => name.replace(/_[0-9a-f]{10}$/, ""));
    assert.deepEqual(
      [...new Set(names)].filter((name) => !known.has(name)),
      [],
    );
    assert.equal(text.includes("sys_ck_ticket_0b483ff81d"), engine === "postgres");
    assert.doesNotMatch(text, /RENAME|CHANGE COLUMN/i);
  }
});

test("rules 1 and 8: only another name, order or title is no step", () => {
  const renamed = { model: [team, ticket([code, change(link, { name: "group" })])] };
  for (const engine of engines) {
    const steps = stepsFor(engine, having(link, code), migrationOf(having(link, code), renamed));
    assert.deepEqual(steps, { ok: true, expand: [], contract: [] });
  }
});

test("rules 1 and 8: a renamed field that is removed takes the column of its first name with it", () => {
  const subject = change(code, { name: "subject" });
  const title = change(code, { name: "title" });
  const past = [migrationOf({ model: [team] }, having(subject)), migrationOf(having(subject), having(title))];
  // A new field cannot have the name "subject" again. So one with another name stands beside it.
  const next = migrationOf(having(title), having(due));
  const { contract } = stepsFor("postgres", having(title), next, past);
  assert.deepEqual(
    contract.flatMap((step) => ("sql" in step ? step.sql : [])),
    ['ALTER TABLE "ticket" DROP COLUMN "subject"', 'ALTER TABLE "sys_fold1_ticket_9d63f9365f" DROP COLUMN "subject"'],
  );
});

test("rule 1: what a file says in `runs` and `cost` decides nothing", () => {
  const cost = { postgres: "nothing", mariadb: "nothing" } as const;
  const forged: Migration = {
    ...migration,
    changes: migration.changes.map((one) => ({ ...one, runs: ["expand"], cost })),
  };
  for (const engine of engines) {
    const names = (of: Migration) => {
      const { expand, contract } = stepsFor(engine, before, of);
      return [expand, contract].map((steps) => steps.map(({ name, kind }) => ({ name, kind })));
    };
    assert.deepEqual(names(forged), names(migration));
    assert.ok(stepsFor(engine, before, forged).expand.every(({ name }) => !/^(drop|forget|require)/.test(name)));
  }
});

test("a removal has its change with the yes, and one that is not in the list is refused", () => {
  const confirmed: Migration = {
    ...migration,
    changes: migration.changes.map((one) => (one.loss ? { ...one, confirmed: true } : one)),
  };
  const { contract } = stepsFor("postgres", before, confirmed);
  assert.deepEqual(
    contract.flatMap((step) =>
      "removal" in step ? [[step.name, step.removal?.field?.id, step.removal?.confirmed]] : [],
    ),
    [
      ["drop-column ticket.memo", "fld_memo", true],
      ["drop-column note.price_amount", "fld_price", true],
      ["drop-column note.price_currency", "fld_price", true],
    ],
  );
  const silent = { ...migration, changes: migration.changes.filter(({ loss }) => !loss) };
  assert.throws(() => stepsFor("postgres", before, silent), /^Error: The migration removes fld_memo, and its list/);
});

test("a collection for which no table can be made gives the problems of RFC 17", () => {
  const files: Field = { ...app("fld_files"), name: "files", type: "file", required: false } as Field;
  const next = migrationOf({ model: [team] }, { model: [team, note(files)] });
  const stored = { model: modelOf(team), hidden: [] };
  const steps = stepsOf("postgres", stored, next, storedNames({ finished: [{ migration: next }] }));
  assert.deepEqual(steps.ok ? [] : steps.problems.map(({ code: of, where }) => [of, where]), [
    ["database.unsupported_collection", [{ place: "note: fields: files: type" }]],
  ]);
});
