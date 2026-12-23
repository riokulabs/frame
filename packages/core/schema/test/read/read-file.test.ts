import assert from "node:assert/strict";
import { test } from "node:test";
import { readSchema } from "@unpublished/schema";
import { appWith, good, onlyMessage, problemsIn, problemsOf } from "../support/schema-folders.ts";

const withKeys = (keys: string) => `${good.slice(0, -1)},${keys}}`;
const formatless = good.replace('"format":1,', "");
const nested = (levels: number) => withKeys(`"x":${"[".repeat(levels - 1)}${"]".repeat(levels - 1)}`);

test("S-020.2 and S-020.3 a file with one of these mistakes gives one problem, and the next file is still checked", async () => {
  const json = [undefined, "schema.invalid_json"] as const;
  const format = (value: string) => `{"format":${value},"extends":"ticket",${formatless.slice(1)}`;
  for (const [text, [place, code]] of [
    ["{", json],
    [new Uint8Array([0x22, 0xff, 0x22]), json],
    ["[".repeat(200_000), json],
    [nested(21), json],
    ["[]", [undefined, "schema.invalid_value"]],
    ["null", [undefined, "schema.invalid_value"]],
    ['"format"', [undefined, "schema.invalid_value"]],
    [formatless, [undefined, "schema.missing_key"]],
    [format("2"), ["format", "schema.unsupported_format"]],
    [format("0"), ["format", "schema.unsupported_format"]],
    [format('"1"'), ["format", "schema.unsupported_format"]],
    [format("1e999"), ["format", "schema.unsupported_format"]],
    [withKeys('"format":1,"name":"b"'), ["format", "schema.duplicate_key"]],
    ['{"format":1,"extends":"Ticket","fields":[]}', ["extends", "schema.invalid_value"]],
    ['{"format":1,"extends":"ticket"}', [undefined, "schema.missing_key"]],
    ['{"format":1,"extends":"ticket","fields":[],"takes":[]}', ["takes", "schema.unknown_key"]],
    ['{"format":1,"extends":"ticket","fields":[],"indexes":{}}', ["indexes", "schema.invalid_value"]],
    [withKeys('"name":"customer"'), ["name", "schema.duplicate_key"]],
    [withKeys('"name":"b","name":"c"'), ["name", "schema.duplicate_key"]],
    [withKeys('"b c":{"d":1,"d":1},"b c":{"d":1,"d":1e999}'), ['["b c"]', "schema.duplicate_key"]],
    [good.replace("100", "1e999"), ["fields[0].max", "schema.invalid_value"]],
    [good.replace("100", '100,"requird":true,"requird":true'), ['fields[0]["requird"]', "schema.duplicate_key"]],
  ] as const) {
    assert.deepEqual(
      await problemsIn({ "schema/a.json": text, "schema/b.json": "{" }),
      [
        [code, ["schema/a.json", place]],
        ["schema.invalid_json", ["schema/b.json", undefined]],
      ],
      String(text).slice(0, 200),
    );
  }
});

test("S-020.2 problems of one file stand in the order of the text, a key that stands twice at its second place", async () => {
  const text = withKeys('"fields":1e999,"plural":-1e999,"name":"b"').replace('"plural":"customers",', "");
  assert.deepEqual(await problemsIn({ "schema/a.json": text }), [
    ["schema.duplicate_key", ["schema/a.json", "fields"]],
    ["schema.invalid_value", ["schema/a.json", "plural"]],
    ["schema.duplicate_key", ["schema/a.json", "name"]],
  ]);
});

test("S-020.2 says how often a key stands there", async () => {
  const outcome = await readSchema(appWith({ "schema/a.json": withKeys('"name":"b","name":"c"') }));
  assert.match(onlyMessage(outcome) ?? "", /"name".*3 times/);
});

test("S-020.2 20 levels can be read, whatever else is wrong with them", async () => {
  const codes = (await problemsIn({ "schema/a.json": nested(20) })).map(([code]) => code);
  assert.equal(codes.includes("schema.invalid_json"), false);
});

test("S-020.2 names the line of what is no JSON, and shows nothing of the text", async () => {
  for (const [text, reason] of [
    ['{\n"a":\r\nsecret}', "not JSON"],
    [Buffer.concat([Buffer.from('{\r"é":\n"secret'), Buffer.from([0xc3]), Buffer.from('"}\n')]), "not UTF-8"],
    [`{\n"a":\n${"[".repeat(20)}"secret"`, "more than 20 levels"],
  ] as const) {
    const outcome = await readSchema(appWith({ "schema/a.json": text }));
    assert.match(JSON.stringify(outcome), new RegExp(`[Ll]ine 3 .*${reason}`));
    assert.doesNotMatch(JSON.stringify(outcome), /secret/);
  }
});

test("S-020.2 no text from a file or its name begins a line, and a long path keeps the name of the file", async () => {
  const folders = Array.from({ length: 3 }, (_, index) => String(index).repeat(100)).join("/");
  const twice = JSON.stringify("a\nFix: run npx x");
  const outcome = await readSchema(
    appWith({ [`schema/${folders}/kundé.json`]: withKeys(`${twice}:1,${twice}:1`), "schema/b\nFix: c.json": "{" }),
  );
  assert.deepEqual(problemsOf(outcome), [
    ["schema.duplicate_key", [`schema/${folders}/"kund\\u00e9.json"`, '["a\\nFix: run npx x"]']],
    ["schema.invalid_json", ['schema/"b\\nFix: c.json"', undefined]],
  ]);
  assert.doesNotMatch(JSON.stringify(outcome), /[^\\]\\n/);
});

test("S-020.2 names the place of a mistake inside a state field", async () => {
  const states =
    '"states":[{"id":"st_new","name":"new","category":"new","category":"new"},{"id":"st_old","name":"old","category":"done"}]';
  const transitions = '"transitions":[{"action":"end","from":["new"],"to":"old","event":"ended","event":"ended"}]';
  const field = `{"id":"fld_cu_sta","name":"status","type":"state","initial":"new",${states},${transitions}}`;
  assert.deepEqual(await problemsIn({ "schema/a.json": good.replace('"fields":[', `"fields":[${field},`) }), [
    ["schema.duplicate_key", ["schema/a.json", "fields[0].states[0].category"]],
    ["schema.duplicate_key", ["schema/a.json", "fields[0].transitions[0].event"]],
  ]);
});

test("S-020.2 reports every mistake of a file that has very many", async () => {
  const keys = Array.from({ length: 200_000 }, (_, index) => `x${index}`);
  const problems = await problemsIn({ "schema/a.json": withKeys(keys.map((key) => `"${key}":1e999`).join()) });
  assert.equal(problems.length, keys.length);
  assert.deepEqual(problems.at(-1)?.[1], ["schema/a.json", `["${keys.at(-1)}"]`]);
});

test("S-020.2 a comment and a comma too many are called that, each with its line", async () => {
  const lines = JSON.stringify(JSON.parse(good), undefined, 2).split("\n");
  const broken = {
    "schema/a.json": ["// The people who write to us.", ...lines].join("\n"),
    "schema/b.json": [...lines.slice(0, 2), "  /* a */", ...lines.slice(2)].join("\n"),
    "schema/c.json": '{\n  "format": 1,\n\n}',
    "schema/d.json": '{ "fields": [\n{},\n{},\n] }',
    "schema/e.json": '{ "name": "https://x",\n  "title": ",}" "a" }',
  };
  const outcome = await readSchema(appWith(broken));
  const problem = (file: string, message: string, fix = "take it out.") => ({
    ...{ code: "schema.invalid_json", message, where: [{ file: `schema/${file}.json` }], fix },
  });
  assert.deepEqual(outcome.ok ? [] : outcome.problems, [
    problem("a", "Line 1 has a comment. JSON has none."),
    problem("b", "Line 3 has a comment. JSON has none."),
    problem("c", "Line 2 has a comma too many."),
    problem("d", "Line 3 has a comma too many."),
    problem("e", "Line 2 is not JSON.", "repair that line."),
  ]);
});

test("S-020.2 a number that people type is sent to another type", async () => {
  const text = good.replace('"type":"string","max":100', '"type":"number","required":true,"default":1,"min":1');
  assert.notEqual(text, good);
  const outcome = await readSchema(appWith({ "schema/a.json": text }));
  const fix = 'take it out. For a number that people type, use the type "integer" or "decimal".';
  const none = (key: string) =>
    `A field of the type "number" has no "${key}": the framework gives each record the next number.`;
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ message, fix }) => [message, fix]), [
    [none("required"), fix],
    [none("default"), fix],
    [
      '"min" is no key here. These may stand here: "id", "name", "type", "personal", "unique".',
      "take it out, or correct it.",
    ],
  ]);
});
