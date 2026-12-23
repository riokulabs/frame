import assert from "node:assert/strict";
import { test } from "node:test";
import { journalTables } from "../../src/run/journal.ts";
import { rightsIn } from "../../src/run/rights.ts";
import { directoryTables } from "../../src/tables/system.ts";
import { tablesOf } from "../../src/tables/tables.ts";
import { realModel } from "../fixtures/real-model.ts";
import { ownRights } from "../support/rights.ts";

test("(S) RFC 19 rule 52: each table of the framework is named with its rights, and one that is not gets none", () => {
  const built = tablesOf("postgres", realModel());
  assert.ok(built.ok);
  const tables = [...built.tables, ...directoryTables("postgres", "many"), ...journalTables("postgres")];
  const names = [...new Set(tables.map(({ name }) => name))].sort();
  assert.deepEqual(names, Object.keys(ownRights).sort());
  assert.deepEqual(Object.fromEntries(names.map((name) => [name, rightsIn(name)])), ownRights);
  assert.throws(() => rightsIn("sys_forgotten"), /what the account of the app may do in the table sys_forgotten/);
  assert.deepEqual(rightsIn("ticket"), ["SELECT", "INSERT", "UPDATE", "DELETE"]);
});
