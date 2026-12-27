import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field, IndexPart } from "@unpublished/schema";
import type { Engine } from "../../src/connect/connect.ts";
import { app, collection } from "../fixtures/helpdesk-model.ts";
import { engines } from "../support/empty-database.ts";
import { acme, makeDesk } from "../support/tables.ts";

const free = { required: false, unique: false } as const;
const field = (name: string) => ({ ...app(`fld_${name}`), name });
const member = { owner: "core", id: "col_member" } as const;

type Of<F> = F extends { type: infer T } ? Omit<F, "owner" | "id" | "name"> & { type: T } : never;
type Stored = [postgres: string | null, mariadb: string | null];
const nothing: Stored = [null, null];
const both = (text: string): Stored => [text, text];
/** Every type, with a default where it may have one, and what each of its columns then holds as text. */
const types: Record<string, [definition: Of<Field>, columns: Record<string, Stored>]> = {
  empty: [{ type: "enum", options: [""], default: "", ...free }, { empty: both("") }],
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
  string: [{ type: "string", max: 9, default: "it's", ...free }, { string: nothing }],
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

type Size = Partial<Record<"string" | "text" | "enum" | "zonedDatetime" | "integer", number>>;

for (const engine of engines) {
  const at = engine === "postgres" ? 0 : 1;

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
}
