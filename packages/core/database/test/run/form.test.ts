// The number of the form and the tables that belong to it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { controlTables } from "../../src/run/control.ts";
import { ownForm } from "../../src/run/form.ts";
import { type FormStep, faultsIn, ourForms } from "../../src/run/forms.ts";
import { journalTables } from "../../src/run/journal.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { realModel } from "../fixtures/real-model.ts";
import { laterForms } from "../support/later-forms.ts";

const forms = JSON.parse(readFileSync(join(import.meta.dirname, "../fixtures/forms.json"), "utf8"));

test("S-076.3 a table of the framework that changes gets a new form, or an older version would use it wrongly", () => {
  const hashes = (["postgres", "mariadb"] as const).map((engine) => {
    const built = tablesOf(engine, realModel());
    assert.ok(built.ok);
    const all = [...journalTables(engine), ...controlTables(engine), ...built.tables];
    const tables = new Map(all.map((table) => [table.name, table]));
    const statements = createStatements(engine, [...tables.values()]).toSorted();
    return [engine, createHash("sha256").update(statements.join("\n")).digest("hex")];
  });
  assert.deepEqual(
    Object.fromEntries(hashes),
    forms[ownForm],
    "The tables of the framework have changed. Before the first release: write these hashes into forms.json, and make databases from " +
      "before anew. After it: raise ownForm, and add a line. A line that is there never changes.",
  );
});

test("S-076.2 a step that would hold a large app up, or break the version before, is refused in a form", () => {
  assert.deepEqual([faultsIn(ourForms), faultsIn(laterForms)], [[], []]);
  const both = (text: string) => ({ postgres: text, mariadb: text });
  const expand: FormStep[] = [
    { kind: "index", table: "sys_job", name: "sys_ix_x", on: ["state"] },
    { kind: "fill", table: "sys_change", column: "x", value: both("1"), by: ["id"] },
    { kind: "remove", table: "sys_member", column: { name: "kind", type: both("text") }, loses: "nothing" },
    { kind: "column", table: "sys_member", name: "a", type: both("integer NOT NULL") },
    { kind: "column", table: "sys_member", name: "b", type: both("integer"), standard: both("random()") },
  ];
  const contract: FormStep[] = [
    { kind: "required", table: "sys_record", column: "x", type: both("integer") },
    { kind: "remove", table: "sys_member", column: { name: "name", type: both("text") }, loses: "nothing" },
    { kind: "remove", table: "sys_job", column: { name: "input", type: both("text") }, loses: "nothing" },
    { kind: "remove", table: "sys_user", index: "sys_ix_y", loses: "nothing" },
  ];
  const forms = [{ form: 2, version: "2.0.0", expand, contract }];
  assert.deepEqual(faultsIn({ own: 3, forms, reaches: { form: 1, version: "1.0.0" } }), [
    "The forms are 2, and not all from 2 to 3.",
    "Form 2: remove sys_member.kind would break the version before. It belongs to contracting.",
    "Form 2: fill sys_change.x can be out of date once the version before writes. It belongs to contracting.",
    "Form 2: remove sys_member.name takes values of members away, which the history and the trash still have. This version cannot do that yet.",
    "Form 2: remove sys_user.sys_ix_y leaves out the database with the list of companies, which has this table too.",
    "Form 2: add-column sys_member.a is required and has no standard, so the version before could not write a row any more.",
    "Form 2: add-column sys_member.b has a standard that is not a fixed value, so every row would be written anew.",
    "Form 2: add-index sys_ix_x reads or writes every row, and sys_job can grow.",
    "Form 2: fill sys_change.x reads or writes every row, and sys_change can grow.",
    "Form 2: require sys_record.x reads or writes every row, and sys_record can grow.",
    "Form 2: remove sys_job.input reads or writes every row, and sys_job can grow.",
  ]);
});
