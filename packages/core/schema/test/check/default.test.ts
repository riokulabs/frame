import assert from "node:assert/strict";
import { test } from "node:test";
import { readSchema } from "@unpublished/schema";
import { appWith, customer, onlyMessage, problemsIn } from "../support/schema-folders.ts";

const file = "schema/a.json";
const [invalid, missing, twice] = ["schema.invalid_value", "schema.missing_key", "schema.duplicate_key"];

/** A file with these fields, and one name for each. */
const fileWith = (fields: readonly object[]) =>
  JSON.stringify({
    ...customer,
    fields: fields.map((field, index) => ({ id: `fld_a${index}`, name: `a${index}`, ...field })),
  });
const check = (text: string) => problemsIn({ [file]: text });
const messageOf = async (field: object) => onlyMessage(await readSchema(appWith({ [file]: fileWith([field]) }))) ?? "";

const emoji = "\u{1f600}";
const euro = { amount: "10.1234", currency: "EUR" };
const berlin = { local: "2027-01-31T10:00:00", zone: "Europe/Berlin" };
const start = "2027-01-31T10:00:00Z";
const decimal = { type: "decimal", precision: 5, scale: 2 };
const options = ["low", "mid", "high"];

const defaults: [field: object, right: unknown[], wrong: unknown[]][] = [
  [{ type: "string" }, ["", "a".repeat(512)], ["a".repeat(513), 5, null]],
  [{ type: "string", max: 3 }, ["abc", emoji.repeat(3)], ["abcd"]],
  [{ type: "string", required: true }, ["a"], [""]],
  [{ type: "string", required: false }, [""], []],
  [{ type: "text" }, ["", "a".repeat(513)], [1, "a\u0000"]],
  [{ type: "text", required: true }, ["a"], [""]],
  [{ type: "integer" }, [0, -9007199254740991], ["1", 1.5]],
  [{ type: "integer", min: 2, max: 4 }, [2, 4], [1, 5]],
  [decimal, ["999.99", "-0.01"], ["1000.00", "0.001", 1.5]],
  [{ type: "bigint" }, ["9223372036854775807"], ["9223372036854775808", 1]],
  [{ type: "float" }, [1.5], ["1.5"]],
  [{ type: "boolean", required: true }, [true, false], ["true", 0]],
  [{ type: "date" }, ["2028-02-29"], ["2027-02-29"]],
  [{ type: "time" }, ["23:59:59"], ["24:00:00"]],
  [{ type: "datetime" }, [start], ["2027-01-31T10:00:00"]],
  [
    { type: "zonedDatetime" },
    [berlin],
    [{ ...berlin, zone: "PST" }, { ...berlin, local: "9999-12-31T00:00:00" }, start],
  ],
  [
    { type: "money" },
    [euro],
    [
      { ...euro, amount: "10.12345" },
      { amount: 1, currency: "eur", note: "x" },
    ],
  ],
  [
    { type: "period" },
    [
      { start, end: null },
      { start, end: "2027-01-31T10:00:01Z" },
    ],
    [
      { start, end: "2027-01-31T09:59:59Z" },
      { start, end: start },
    ],
  ],
  [{ type: "enum", options }, ["low", "high"], ["Low", ""]],
];

test("S-020 a default is a value of its field: one problem for each that is not, at the default", async () => {
  const cases = defaults.flatMap(([field, right, wrong]) => [
    ...right.map((value) => ({ field: { ...field, default: value }, isRight: true })),
    ...wrong.map((value) => ({ field: { ...field, default: value }, isRight: false })),
  ]);
  const expected = cases.flatMap(({ isRight }, index) =>
    isRight ? [] : [[invalid, [file, `fields[${index}].default`]]],
  );
  assert.deepEqual(await check(fileWith(cases.map(({ field }) => field))), expected);
});

test("S-020.2 names the default, the part of it that is wrong, and what is expected", async () => {
  for (const [field, expected] of [
    [{ type: "integer", min: 2, max: 4, default: 5 }, /^5 .*Expected: a whole number from 2 to 4\.$/],
    [{ type: "string", required: true, default: "" }, /^"" .*not empty, because the field is required\.$/],
    [{ type: "money", default: { ...euro, amount: "10.12345" } }, /Expected: amount: [^;]* 4 after it\.$/],
    [{ type: "money", default: { amount: 1, currency: "eur" } }, /Expected: amount: [^;]*; currency: [^;]*\.$/],
    // "" is no option here, and nothing more is wrong with it.
    [{ type: "enum", options, required: true, default: "" }, /Expected: [^;]*\.$/],
    [{ type: "period", default: { start, end: start } }, /Expected: end: null, or later than start\.$/],
  ] as const) {
    assert.match(await messageOf(field), expected);
  }
});

test("RFC 13 rule 16: beside another wrong setting, the default is not checked", async () => {
  const wrong: [field: object, code: string | undefined, ...places: string[]][] = [
    [{ type: "string", max: 0, default: 5 }, invalid, ".max"],
    [{ type: "string", default: 5, personal: "no" }, invalid, ".personal"],
    [{ type: "integer", min: 5, max: 1, default: "x" }, invalid, ".max"],
    [{ type: "enum", options: ["a", ""], default: "b" }, invalid, ".options[1]"],
    [{ type: "enum", options: ["a", "a"], default: "b" }, invalid, ".options[0]", ".options[1]"],
    [{ type: "decimal", precision: 5, default: "x" }, missing, ""],
  ];
  assert.deepEqual(
    await check(fileWith(wrong.map(([field]) => field))),
    wrong.map(([, code, ...places], index) => [code, ...places.map((place) => [file, `fields[${index}]${place}`])]),
  );
  const text = fileWith([{ type: "string", max: 3, default: "abcd" }]).replace('"max":3', '"max":3,"max":9');
  assert.deepEqual(await check(text), [[twice, [file, "fields[0].max"]]]);
});

test("RFC 13 rule 15: a default that stands twice or is too large a number is one problem", async () => {
  const text = fileWith([{ type: "float", default: 1 }]);
  for (const [value, code] of [
    ["1e999", invalid],
    ['"x","default":"y"', twice],
  ]) {
    assert.deepEqual(await check(text.replace('"default":1', `"default":${value}`)), [
      [code, [file, "fields[0].default"]],
    ]);
  }
});
