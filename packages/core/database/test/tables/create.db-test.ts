import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field, IndexPart } from "@unpublished/schema";
import type { Engine } from "../../src/connect/connect.ts";
import { createIndex } from "../../src/tables/tables.ts";
import { app, collection } from "../fixtures/helpdesk-model.ts";
import { engines } from "../support/empty-database.ts";
import { acme, makeDesk } from "../support/tables.ts";

const free = { required: false, unique: false } as const;
const field = (name: string) => ({ ...app(`fld_${name}`), name });
const member = { owner: "core", id: "col_member" } as const;
const here = { postgres: "current_schema()", mariadb: "DATABASE()" };

const indexesOf: Record<Engine, string> = {
  postgres: "SELECT indexname AS name FROM pg_indexes WHERE tablename = 'big' AND indexname NOT LIKE 'sys_pk%'",
  mariadb: `SELECT DISTINCT index_name AS name FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'big' AND index_name <> 'PRIMARY'`,
};

/** 63 indexes: 60 of fields, and those that a number, a unique field and a relation always have. */
function withMostIndexes() {
  const plain = Array.from({ length: 60 }, (_, index): Field => ({ ...field(`f${index}`), type: "integer", ...free }));
  const indexes = plain.map(({ owner, id }): IndexPart[] => [{ field: { owner, id } }]);
  const always: Field[] = [
    { ...field("number"), type: "number", unique: false },
    { ...field("code"), type: "string", max: 512, required: false, unique: true },
    { ...field("member"), type: "relation", target: member, global: false, onDelete: "restrict", ...free },
  ];
  // The same as the first one, because each index ends with the ID.
  const again: IndexPart[] = [{ field: app("fld_f0") }, { system: "id" }];
  return collection(app("col_big"), "big", [...plain, ...always], { indexes: [...indexes, again] });
}

type Of<F> = F extends { type: infer T } ? Omit<F, "owner" | "id" | "name"> & { type: T } : never;
type Stored = [postgres: string | null, mariadb: string | null];
const nothing: Stored = [null, null];
const both = (text: string): Stored => [text, text];
/** Every type, with a default where it may have one, and what each of its columns then holds as text. */
const types: Record<string, [definition: Of<Field>, columns: Record<string, Stored>]> = {
  string: [{ type: "string", max: 9, default: "it's", ...free, required: true }, { string: both("it's") }],
  empty: [{ type: "string", max: 9, default: "", ...free }, { empty: both("") }],
  integer: [{ type: "integer", default: -3, ...free, required: true }, { integer: both("-3") }],
  zero: [{ type: "integer", default: 0, ...free }, { zero: both("0") }],
  bigint: [{ type: "bigint", default: "9223372036854775807", ...free }, { bigint: both("9223372036854775807") }],
  decimal: [{ type: "decimal", precision: 12, scale: 2, default: "-1.50", ...free }, { decimal: both("-1.50") }],
  float: [{ type: "float", default: 0.5, required: false }, { float: both("0.5") }],
  yes: [{ type: "boolean", default: true, required: true }, { yes: ["true", "1"] }],
  no: [{ type: "boolean", default: false, required: false }, { no: ["false", "0"] }],
  day: [{ type: "date", default: "2026-12-23", ...free }, { day: both("2026-12-23") }],
  hour: [{ type: "time", default: "10:00:00", ...free }, { hour: both("10:00:00") }],
  at: [
    { type: "datetime", default: "2026-12-23T10:00:00.5Z", ...free },
    { at: ["2026-12-23 10:00:00.5+00", "2026-12-23 10:00:00.500"] },
  ],
  choice: [{ type: "enum", options: ["a", "b"], default: "b", ...free, required: true }, { choice: both("b") }],
  status: [
    {
      ...{ type: "state", initial: app("st_open"), transitions: [] },
      states: [{ id: "st_open", name: "open", category: "active", effects: [] }],
    },
    { status: both("st_open") },
  ],
  // These have no default in the table.
  text: [{ type: "text", default: "long", required: false }, { text: nothing }],
  price: [
    { type: "money", required: false },
    { price_amount: nothing, price_currency: nothing },
  ],
  span: [
    { type: "period", required: false },
    { span_start: nothing, span_end: nothing },
  ],
  meeting: [
    { type: "zonedDatetime", required: false },
    { meeting_local: nothing, meeting_zone: nothing, meeting_utc: nothing },
  ],
  member: [{ type: "relation", target: member, global: false, onDelete: "restrict", ...free }, { member_id: nothing }],
};

/** Each tries to end its text, or means something else than it says to one of the servers. */
const dangerous = [
  ...["it's", "\\", "\\'", "'\\", "\\\\''", "$& $' $1 ? :a", "two\nlines", "\\n \\0 \\x27", "é 日本 🎫", '"`'],
  ...["', \"b\" text DEFAULT '", "\\', `b` text DEFAULT \\'", "'); DROP TABLE one; --", "' || 'x", "E'x'"],
];

type Size = Partial<Record<"string" | "text" | "enum" | "zonedDatetime" | "integer", number>>;
/** The largest that are allowed (rule 27). MariaDB takes no table with more than 31 of `string`, whatever they hold. */
const largest: Size[] = [{ string: 31, text: 161 }, { text: 109, integer: 141 }, { enum: 192 }, { zonedDatetime: 141 }];
/** 40 bytes stay in the row on MariaDB, and more go elsewhere. So 40 are the heaviest. */
const texts = ["x".repeat(40), "🎫".repeat(40)];

const sized = (size: Size): Field[] =>
  Object.entries(size).flatMap(([type, count]) =>
    Array.from(
      { length: count },
      (_, index) => ({ ...field(`${type.toLowerCase()}${index}`), type, max: 40, options: [], ...free }) as Field,
    ),
  );

for (const engine of engines) {
  const at = engine === "postgres" ? 0 : 1;

  test(`${engine}: RFC 17 rules 12 and 15: takes 63 indexes, and MariaDB not one more`, async (t) => {
    const { ask, create } = await makeDesk(t, engine);
    const [table] = await create(withMostIndexes());
    assert.ok(table);
    assert.equal((await ask(indexesOf[engine])).length, 63);
    const more = ask(
      createIndex(engine, table, { name: "one_more", kind: "ix", columns: ["workspace_id", "f1", "f2"] }),
    );
    await (engine === "mariadb" ? assert.rejects(more, { code: "database.failed" }) : more);
  });

  test(`${engine}: RFC 17 rules 6, 8 and 9: takes every type, and gives a record the defaults it lacks`, async (t) => {
    const { ask, create, add } = await makeDesk(t, engine);
    const fields = Object.entries(types).map(([name, [definition]]) => ({ ...field(name), ...definition }) as Field);
    // A number never has a default.
    await create(collection(app("col_all"), "all", [...fields, { ...field("number"), type: "number", unique: true }]));
    await add("all", acme, 1, { number: 7 });
    const expected = Object.entries(Object.assign({}, ...Object.values(types).map(([, columns]) => columns))).map(
      ([name, stored]) => [name, (stored as Stored)[at]],
    );
    const mark = engine === "postgres" ? '"' : "`";
    const kind = engine === "postgres" ? "text" : "char";
    const columns = expected.map(([name]) => `CAST(${mark}${name}${mark} AS ${kind}) AS ${mark}${name}${mark}`);
    assert.deepEqual(await ask(`SELECT ${columns.join(", ")} FROM ${mark}all${mark}`), [Object.fromEntries(expected)]);
  });

  test(`${engine}: RFC 17 rule 24: a dangerous default arrives as it was, and changes no table`, async (t) => {
    const { ask, create, add } = await makeDesk(t, engine);
    const fields = dangerous.map(
      (text, index): Field => ({ ...field(`f${index}`), type: "string", max: 512, default: text, ...free }),
    );
    const [table] = await create(collection(app("col_one"), "one", fields));
    await add("one", acme, 1);
    const names = fields.map(({ name }) => name);
    const [record = {}] = await ask(`SELECT ${names.join(", ")} FROM one`);
    assert.deepEqual(
      names.map((name) => record[name]),
      dangerous,
    );
    const columns = await ask(
      `SELECT column_name AS name FROM information_schema.columns
       WHERE table_schema = ${here[engine]} AND table_name = 'one' ORDER BY ordinal_position`,
    );
    assert.deepEqual(
      columns.map(({ name }) => name),
      table?.columns.map(({ name }) => name),
    );
  });

  test(`${engine}: RFC 17 rule 27: saves a full record in the largest tables that are allowed`, async (t) => {
    for (const size of largest) {
      const { ask, create, add } = await makeDesk(t, engine);
      const fields = sized(size);
      const [table] = await create(collection(app("col_wide"), "wide", fields));
      const own = table?.columns.filter((column) => column.field !== undefined) ?? [];
      const valueFor = { text: "", integer: Number.MAX_SAFE_INTEGER, datetime: "2026-12-23 10:00:00.123" };
      for (const [index, text] of texts.entries()) {
        const values = own.map(({ name, form }) => [
          name,
          form === "text" ? text : form === "integer" ? valueFor.integer : valueFor.datetime,
        ]);
        await add("wide", acme, index, Object.fromEntries(values));
      }
      const [column = ""] = own.filter(({ form }) => form === "text").map(({ name }) => name);
      const saved = await ask(`SELECT ${column} AS value FROM wide ORDER BY id`);
      assert.deepEqual(
        saved,
        texts.map((value) => ({ value })),
        JSON.stringify(size),
      );
    }
  });
}
