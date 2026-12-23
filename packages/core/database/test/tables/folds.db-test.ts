// RFC 28 rules 4 to 10 on a server: the row with the folded forms belongs to its record, and to no other.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "@unpublished/schema";
import { foldTableName } from "../../src/tables/folds.ts";
import { app, collection } from "../fixtures/helpdesk-model.ts";
import { engines } from "../support/empty-database.ts";
import { acme, birch, idOf, makeDesk } from "../support/tables.ts";

const refused = { name: "DatabaseError", code: "database.reference" };
const text = (name: string, more: object = {}) =>
  ({ ...app(`fld_${name}`), name, type: "string", max: 512, required: false, unique: false, ...more }) as Field;
const folds = "sys_fold1_note_c0bb109dff";
const note = collection(app("col_note"), "note", [text("title", { default: "new" }), text("place")], {
  ...{ title: app("fld_title"), indexes: [[{ field: app("fld_place") }]] },
});

for (const engine of engines) {
  test(`${engine}: RFC 28 rules 4 to 7: a row has a record of its own workspace, and goes with it`, async (t) => {
    const { ask, create, write, add } = await makeDesk(t, engine);
    await create(note);
    const fold = (workspace: string, number: number, title: string | null = null) =>
      write(folds, { workspace_id: workspace, id: idOf(number), title });
    const rows = () => ask(`SELECT title AS title, place AS place FROM ${folds} ORDER BY id`);
    await add("note", acme, 1);
    await add("note", acme, 2);
    await add("note", birch, 11);
    await assert.rejects(fold(acme, 99), refused, "nobody has this record");
    await assert.rejects(fold(acme, 11), refused, "a record of another workspace");
    await fold(acme, 1, "muller");
    await fold(acme, 2);
    await fold(birch, 11, "berlin");
    await ask(`DELETE FROM note WHERE workspace_id = '${acme}' AND id = '${idOf(1)}'`);
    assert.deepEqual(await rows(), [
      { title: null, place: null },
      { title: "berlin", place: null },
    ]);
  });

  test(`${engine}: RFC 28 rule 10: a release that leaves out a text leaves it empty, in both tables`, async (t) => {
    const { ask, create, write, add } = await makeDesk(t, engine);
    await create(note);
    await add("note", acme, 1, { place: "Berlin" });
    await write(folds, { workspace_id: acme, id: idOf(1), place: "berlin" });
    assert.deepEqual(await ask("SELECT title AS title, place AS place FROM note"), [{ title: null, place: "Berlin" }]);
    assert.deepEqual(await ask(`SELECT title AS title, place AS place FROM ${folds}`), [
      { title: null, place: "berlin" },
    ]);
  });

  test(`${engine}: RFC 28 rules 4, 5 and 8: takes 31 long texts at once, and the longest names`, async (t) => {
    const { ask, create, add, write } = await makeDesk(t, engine);
    const table = "n".repeat(63);
    const names = Array.from({ length: 31 }, (_, index) => `t${index}`);
    const fields = names.map((name) => text(name));
    const indexes = fields.map(({ owner, id }) => [{ field: { owner, id } }]);
    await create(collection(app("col_note"), table, fields, { indexes }));
    await add(table, acme, 1);
    const values = Object.fromEntries(names.map((name) => [name, "\u{1f3ab}".repeat(512)]));
    await write(foldTableName(table), { workspace_id: acme, id: idOf(1), ...values });
    assert.deepEqual(await ask(`SELECT ${names.join(", ")} FROM ${foldTableName(table)}`), [values]);
  });
}
