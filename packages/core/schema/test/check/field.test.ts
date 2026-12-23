import assert from "node:assert/strict";
import { test } from "node:test";
import { readSchema } from "@unpublished/schema";
import { appWith, customer, onlyMessage, problemsIn } from "../support/schema-folders.ts";

const [invalid, unknown, missing] = ["schema.invalid_value", "schema.unknown_key", "schema.missing_key"];

/** What each type needs beside `id`, `name` and `type`. */
const needed: Record<string, object> = {
  decimal: { precision: 10, scale: 2 },
  enum: { options: ["low", "high"] },
  relation: { target: "customer" },
};
const types = [
  ...["string", "text", "integer", "decimal", "bigint", "float", "number", "boolean", "date", "time", "datetime"],
  ...["zonedDatetime", "period", "money", "enum", "relation"],
];

const fileWith = (field: object, changes: object = {}) =>
  JSON.stringify({ ...customer, fields: [customer.fields[0], { id: "fld_a", name: "a", ...field }], ...changes });
/** The problems of the second field, each as its code and its places in that field. */
const checkText = async (text: string) =>
  (await problemsIn({ "schema/a.json": text })).map(([code, ...where]) => [
    code,
    ...where.map((at) => at[1]?.replace(/^fields\[1\]\.?/, "")),
  ]);
const check = (type: string, settings: object, changes: object = {}) =>
  checkText(fileWith({ type, ...needed[type], ...settings }, changes));
const messageOf = async (text: string) => onlyMessage(await readSchema(appWith({ "schema/a.json": text }))) ?? "";

const flags = { right: [true, false], wrong: [null, "true", 1] };
const emoji = "\u{1f600}";
const settings: [key: string, types: string[], values: { right: unknown[]; wrong: unknown[] }][] = [
  ["personal", types, flags],
  ["required", types.filter((type) => type !== "number"), flags],
  // Its values are in default.test.ts.
  ["default", types.filter((type) => type !== "number" && type !== "relation"), { right: [], wrong: [] }],
  [
    "unique",
    [...["string", "integer", "decimal", "enum", "relation"], ...["number", "bigint", "date", "time", "datetime"]],
    flags,
  ],
  ["max", ["string"], { right: [1, 512], wrong: [0, 513, 1.5, -1, "200", null] }],
  ...["min", "max"].map((key): (typeof settings)[number] => [
    key,
    ["integer"],
    {
      right: [0, -9007199254740991, 9007199254740991],
      wrong: [-9007199254740992, 9007199254740992, 1.5, "1", null],
    },
  ]),
  ["precision", ["decimal"], { right: [2, 38], wrong: [0, 39, 2.5, "9", null] }],
  ["scale", ["decimal"], { right: [0, 10], wrong: [-1, 39, 0.5, "2", null] }],
  [
    "options",
    ["enum"],
    {
      right: [["a"], ["a".repeat(64)], [emoji.repeat(64)], ["constructor", "createdAt"], ["é", "e"], ["Low", "low"]],
      wrong: [[], "low", null, {}],
    },
  ],
  [
    "target",
    ["relation"],
    {
      right: ["core.member", "csat.survey", "core-x.a_b", "n".repeat(40), "sys_log"],
      wrong: ["Customer", "a.b.c", "a.", ".a", "A.b", "a_b.c", "a\n", "", "n".repeat(41), 1, null],
    },
  ],
  // What `true` gives is below.
  ["many", ["relation"], { right: [false], wrong: [null, "true", 1, "x"] }],
  ["onDelete", ["relation"], { right: ["restrict", "unlink", "cascade"], wrong: ["delete", "", null, true] }],
];

test("S-020 each type of a field has these settings with these values, and no others", async () => {
  for (const type of types) {
    assert.deepEqual(await check(type, {}), [], type);
    for (const key of new Set(settings.map(([name]) => name))) {
      const values = settings.find(([name, having]) => name === key && having.includes(type))?.[2];
      if (values === undefined) {
        assert.deepEqual(await check(type, { [key]: 1 }), [[unknown, key]], `${type}: ${key}`);
      }
      for (const value of values?.right ?? []) {
        assert.deepEqual(await check(type, { [key]: value }), [], `${type}, ${key}: ${JSON.stringify(value)}`);
      }
      for (const value of values?.wrong ?? []) {
        const shown = `${type}, ${key}: ${JSON.stringify(value)}`;
        assert.deepEqual(await check(type, { [key]: value }), [[invalid, key]], shown);
      }
    }
  }
});

test("S-020.2 names each setting that a type needs, and the values it may have", async () => {
  for (const [type, expected] of [
    ["decimal", /"precision" is missing.* 1 to 38.*"scale" is missing.* 0 to 38/],
    ["enum", /"options" is missing.*at least one option/],
    ["relation", /"target" is missing.*name of a collection/],
  ] as const) {
    const text = fileWith({ type });
    const count = Object.keys(needed[type] ?? {}).length;
    assert.deepEqual(
      await checkText(text),
      Array.from({ length: count }, () => [missing, ""]),
    );
    assert.match(await messageOf(text), expected);
  }
});

test("S-020.2 names the place of an unknown key, and the keys that may stand there", async () => {
  const text = fileWith({ type: "string", requird: true });
  assert.deepEqual(await problemsIn({ "schema/ticket.json": text }), [
    [unknown, ["schema/ticket.json", 'fields[1]["requird"]']],
  ]);
  assert.match(
    await messageOf(text),
    /"requird".*"id", "name", "type", "personal", "required", "default", "unique", "max"\./,
  );
});

test("S-020.2 says what is wrong with a value, and what is allowed", async () => {
  assert.match(await messageOf(fileWith({ type: "string", max: "200" })), /"200".*whole number from 1 to 512/);
  assert.match(await messageOf(fileWith({ type: "integer", max: 1 }).replace('"max":1', '"max":1e999')), /too large/);
});

test("RFC 13 rule 17: says 'not yet' only for a type that is planned", async () => {
  for (const type of ["json", "richText", "component", "blocks", "file", "secret"]) {
    assert.match(await messageOf(fileWith({ type })), /not yet.*"string".*"state"/, type);
  }
  const text = fileWith({ type: "strng" });
  assert.deepEqual(await checkText(text), [[invalid, "type"]]);
  const message = await messageOf(text);
  assert.match(message, /"strng".*"string".*"state"/);
  assert.doesNotMatch(message, /not yet/);
});

test("RFC 13 rules 78 and 89: a relation to many records is 'not yet' there, beside every other mistake", async () => {
  for (const [values, ...expected] of [
    [{}, "many"],
    [{ required: false, unique: false, onDelete: "restrict" }, "many"],
    [{ onDelete: "unlink" }, "many"],
    [{ required: true, unique: true, onDelete: "cascade" }, "required", "unique", "onDelete", "many"],
    // The relation is refused as a required one. That it could not be emptied would only follow from that.
    [{ required: true, onDelete: "unlink" }, "required", "many"],
    [{ required: "yes", unique: 1, onDelete: "never" }, "required", "unique", "onDelete", "many"],
  ] as [object, ...string[]][]) {
    const found = await check("relation", { ...values, many: true });
    assert.deepEqual(
      found,
      expected.map((key) => [invalid, key]),
      JSON.stringify(values),
    );
  }
  const text = fileWith({ type: "relation", target: "customer", many: true });
  assert.match(await messageOf(text), /not yet/);
  const inAppendOnly = fileWith(
    { type: "relation", target: "customer", onDelete: "unlink", many: true },
    { mode: "append-only" },
  );
  const outcome = await readSchema(appWith({ "schema/a.json": inAppendOnly }));
  assert.equal(outcome.ok ? "" : outcome.problems[0]?.fix, 'write "restrict".');
  assert.doesNotMatch(await messageOf(text.replace('"many":true', '"many":"x"')), /not yet/);
});

test("RFC 13 rule 15: a setting that stands twice is not compared with `many`", async () => {
  const text = fileWith({ type: "relation", target: "customer", required: true, many: true });
  const twice = (setting: string) => checkText(text.replace(setting, `${setting},${setting}`));
  assert.deepEqual(await twice('"many":true'), [["schema.duplicate_key", "many"]]);
  assert.deepEqual(await twice('"required":true'), [
    ["schema.duplicate_key", "required"],
    [invalid, "many"],
  ]);
});

test("RFC 13 rule 16: of a field without a known type, only id, name and type are checked", async () => {
  const wrong = { name: "A", requird: 1, required: "yes", max: 0 };
  assert.deepEqual(await checkText(fileWith({ ...wrong, type: "json" })), [
    [invalid, "name"],
    [invalid, "type"],
  ]);
  assert.deepEqual(await checkText(fileWith(wrong)), [
    [missing, ""],
    [invalid, "name"],
  ]);
  assert.deepEqual(await checkText(fileWith({ name: undefined, type: "json" })), [
    [missing, ""],
    [invalid, "type"],
  ]);
  const twice = fileWith({ ...wrong, type: "string" }).replace(
    '"type":"string"}]',
    '"type":"string","type":"string"}]',
  );
  assert.deepEqual(await checkText(twice), [
    [invalid, "name"],
    ["schema.duplicate_key", "type"],
  ]);
});

test("RFC 13 rule 15: two values that do not fit together are one problem, at the second", async () => {
  for (const [type, values, expected] of [
    ["integer", { min: 5, max: 5 }, []],
    ["integer", { max: 4, min: 5 }, ["max"]],
    ["integer", { min: "9", max: 1 }, ["min"]],
    ["integer", { min: 9, max: "1" }, ["max"]],
    ["decimal", { precision: 5, scale: 5 }, []],
    ["decimal", { scale: 6, precision: 5 }, ["scale"]],
    ["decimal", { precision: 0, scale: 6 }, ["precision"]],
    ["decimal", { precision: 0, scale: 39 }, ["precision", "scale"]],
    ["relation", { onDelete: "unlink", required: false }, []],
    ["relation", { onDelete: "unlink", required: true }, ["onDelete"]],
    ["relation", { onDelete: "cascade", required: true }, []],
    ["relation", { onDelete: "unlink", required: "true" }, ["required"]],
  ] as const) {
    const found = await check(type, values);
    assert.deepEqual(
      found,
      expected.map((key) => [invalid, key]),
      `${type}: ${JSON.stringify(values)}`,
    );
  }
});

test("RFC 13 rule 15: a setting that stands twice is not compared with another one", async () => {
  const integer = { type: "integer", min: 5, max: 1 };
  const relation = { type: "relation", target: "customer", required: true, onDelete: "unlink" };
  for (const [field, key, setting] of [
    [integer, "min", '"min":5,'],
    [integer, "max", '"max":1}'],
    [relation, "required", '"required":true,'],
    [relation, "onDelete", '"onDelete":"unlink"}'],
  ] as const) {
    const text = fileWith(field).replace(setting, `${setting.slice(0, -1)},${setting}`);
    assert.deepEqual(await checkText(text), [["schema.duplicate_key", key]], text);
  }
});

test("RFC 13 rules 21, 22 and 24: options are different texts that nobody can mix up", async () => {
  for (const [options, ...expected] of [
    [["a", ""], ["options[1]"]],
    [["a".repeat(65)], ["options[0]"]],
    [[emoji.repeat(65)], ["options[0]"]],
    [["a\u0000"], ["options[0]"]],
    [["\ud83d"], ["options[0]"]],
    [["a\ude00b"], ["options[0]"]],
    [["e\u0301"], ["options[0]"]],
    [[1, null, ["a"]], ["options[0]"], ["options[1]"], ["options[2]"]],
    [
      ["a", "b", "a", "a"],
      ["options[0]", "options[2]", "options[3]"],
    ],
    // What stands twice is only that, also if it is wrong.
    [
      ["", "a", ""],
      ["options[0]", "options[2]"],
    ],
  ] as [unknown[], ...string[][]][]) {
    assert.deepEqual(
      await check("enum", { options }),
      expected.map((places) => [invalid, ...places]),
      JSON.stringify(options),
    );
  }
});

test("RFC 13 rule 28: no relation of an append-only collection loses its target", async () => {
  const appendOnly = { mode: "append-only" };
  for (const [values, expected] of [
    [{ onDelete: "unlink" }, [[invalid, "onDelete"]]],
    [{ onDelete: "unlink", required: true }, [[invalid, "onDelete"]]],
    [
      { onDelete: "unlink", many: true },
      [
        [invalid, "onDelete"],
        [invalid, "many"],
      ],
    ],
    [{ onDelete: "restrict" }, []],
    [{ onDelete: "cascade" }, []],
    [{}, []],
  ] as const) {
    assert.deepEqual(await check("relation", values, appendOnly), expected, JSON.stringify(values));
  }
  const text = fileWith({ type: "relation", target: "customer", onDelete: "unlink", required: true }, appendOnly);
  assert.match(await messageOf(text), /append-only/);
});
