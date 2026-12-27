// The number of the form and the tables that belong to it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { controlTables } from "../../src/run/control.ts";
import { ownForm } from "../../src/run/form.ts";
import { journalTables } from "../../src/run/journal.ts";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { realModel } from "../fixtures/real-model.ts";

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
