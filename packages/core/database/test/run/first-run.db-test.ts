import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field, Ref } from "@unpublished/schema";
import { expand } from "../../src/run/run.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import {
  expected,
  historyOf,
  journalOn as lines,
  namesOf,
  outcomeOf,
  type Plan,
} from "../support/history.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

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
}
