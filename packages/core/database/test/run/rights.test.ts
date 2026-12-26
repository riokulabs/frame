import assert from "node:assert/strict";
import { test } from "node:test";
import { journalTables } from "../../src/run/journal.ts";
import { rightsIn } from "../../src/run/rights.ts";
import { tablesOf } from "../../src/tables/tables.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection, realModel } from "../fixtures/real-model.ts";
import { kinds, ownRights } from "../support/rights.ts";
import { ofDevices } from "../support/several-links.ts";

test("(S) RFC 19 rule 52: each table of the framework is named with its rights, and one that is not gets none", () => {
  const collections = ["team", "ticket"].map((name) =>
    realCollection(app(`col_${name}`), name, [
      { ...app("fld_name"), name: "name", type: "string", max: 100, required: false, unique: false },
    ]),
  );
  const built = tablesOf("postgres", realModel(...collections));
  assert.ok(built.ok);
  const tables = [...built.tables, ...journalTables("postgres")];
  const names = [...new Set(tables.map(({ name }) => name))].sort();
  const expected = { ...ownRights, team: kinds, ticket: kinds };
  assert.deepEqual(names, Object.keys(expected).sort());
  assert.deepEqual(Object.fromEntries(names.map((name) => [name, rightsIn(name)])), expected);
  // Nothing in a link can change.
  assert.deepEqual(rightsIn(ofDevices), ["SELECT", "INSERT", "DELETE"]);
  for (const name of ["sys_forgotten", "sys_fold", "sys_folder_9d63f9365f", "sys_many_x", "sys_many"]) {
    assert.throws(() => rightsIn(name), new RegExp(`what the account of the app may do in the table ${name}`));
  }
});
