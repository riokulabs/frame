// The largest tables that the framework makes, on the servers themselves (RFC 17 rule 27). MariaDB refuses some rows only
// when they are written, so each table gets its largest records too.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStatements, tablesOf } from "../../src/tables/tables.ts";
import { modelOf } from "../fixtures/helpdesk-model.ts";
import { engines } from "../support/empty-database.ts";
import { acme, idOf, makeDesk } from "../support/tables.ts";
import { type Counts, wideCollection } from "../support/wide-collection.ts";

/** Four bytes. */
const longest = "\u{1F600}";
/** 40 bytes stay in the row, and more only leave a pointer there. */
const inRow = "x".repeat(40);

const largestOf = (column: string, isLong: boolean): unknown => {
  if (/^(?:enum|state)/.test(column)) {
    return isLong ? longest.repeat(64) : inRow;
  }
  if (/^string/.test(column)) {
    return isLong ? longest.repeat(512) : inRow;
  }
  return /^text/.test(column) ? (isLong ? longest.repeat(1000) : inRow) : true;
};

const largest: Counts[] = [
  { string: 31 },
  // 65,530 bytes long, of 65,535.
  { string: 31, enum: 6, boolean: 10 },
  // 65,526 bytes long, and weighs 7,855 of 7,900.
  { string: 31, text: 160, boolean: 1 },
];

for (const engine of engines) {
  for (const counts of largest) {
    test(`${engine}: RFC 17 rule 27: a table with ${JSON.stringify(counts)} holds its largest records`, async (t) => {
      const { ask, create, add } = await makeDesk(t, engine);
      const wide = wideCollection(counts);
      await create(wide);
      const names = wide.fields.map(({ name }) => name);
      for (const [number, isLong] of [true, false].entries()) {
        const values = Object.fromEntries(names.map((name) => [name, largestOf(name, isLong)]));
        await add("wide", acme, number, values);
        const [row] = await ask(`SELECT * FROM wide WHERE id = '${idOf(number)}'`);
        const read = names.map((name) => [name, name.startsWith("boolean") ? Boolean(row?.[name]) : row?.[name]]);
        assert.deepEqual(Object.fromEntries(read), values);
      }
    });
  }

  test(`${engine}: RFC 17 rule 27: only MariaDB refuses the table with 32 strings, so nobody gets it`, async (t) => {
    const { ask, create } = await makeDesk(t, engine);
    const [few, many] = [31, 32].map((string) => tablesOf(engine, modelOf(wideCollection({ string }))));
    assert.deepEqual([few?.ok, many?.ok], [true, false]);
    const tables = await create(wideCollection({ string: 31 }));
    const statement = createStatements(engine, tables).find((one) => one.includes("string30"));
    assert.ok(statement);
    // The same table under another name, with one more column.
    const column = /[`"]string30[`"][^,\n]*/.exec(statement)?.[0] ?? "";
    const withOneMore = (table: string, type: string) =>
      statement
        .replaceAll(/sys_([a-z]+)_wide/g, `sys_$1_${table}`)
        .replace(/([`"])wide\1/, `$1${table}$1`)
        .replace(column, `${column}, ${column.replace("string30", "string31").replace("varchar(512)", type)}`);
    // A text there is taken. So it is the length that MariaDB refuses.
    await ask(withOneMore("with_text", engine === "postgres" ? "text" : "mediumtext"));
    const made = ask(withOneMore("with_string", "varchar(512)"));
    await (engine === "mariadb" ? assert.rejects(made, { name: "DatabaseError" }) : made);
  });
}
