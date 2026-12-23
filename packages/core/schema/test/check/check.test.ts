import assert from "node:assert/strict";
import { test } from "node:test";
import { readSchema } from "@unpublished/schema";
import { appWith, customer, good, onlyMessage, problemsIn, ticket } from "../support/schema-folders.ts";

/** The problems of one file, each as its code and its places. */
const check = async (text: string) =>
  (await problemsIn({ "schema/a.json": text })).map(([code, ...where]) => [code, ...where.map((at) => at[1])]);
const checkWith = (changes: object) => check(JSON.stringify({ ...customer, ...changes }));
const withKeys = (keys: string) => `${good.slice(0, -1)},${keys}}`;

const [invalid, reserved] = ["schema.invalid_value", "schema.reserved_name"];
const inJavaScript = [
  ...["constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "prototype", "toLocaleString"],
  ...["toString", "valueOf"],
];
const long = "n".repeat(40);
const field = (changes: object) => ({ fields: [{ ...customer.fields[0], ...changes }] });
const names: [
  what: string,
  changesOf: (name: unknown) => object,
  place: string,
  good: string[],
  bad: unknown[],
  taken: string[],
][] = [
  [
    "name",
    (name) => ({ name }),
    "name",
    ["a", "a_b1", long, "core-x.role", `csat.${long}`, "id", "system"],
    [
      "",
      "a__b",
      "a_",
      "_a",
      "1a",
      "Ticket",
      "a-b",
      "é",
      `${long}n`,
      "a\n",
      "csat.a.b",
      "csat.",
      ".a",
      "Csat.a",
      "c_s.a",
      1,
      null,
    ],
    [
      "sys",
      "core",
      "sys_log",
      "sys__x",
      "core.role",
      "sys.a",
      "csat.constructor",
      "csat.sys_log",
      "csat.core",
      ...inJavaScript,
    ],
  ],
  [
    "plural",
    (plural) => ({ plural }),
    "plural",
    ["a", "a_b1", long],
    ["", "a__b", "Tickets", "csat.surveys", "core.roles", `${long}n`, ["a"]],
    ["sys", "core", "sys_logs", ...inJavaScript],
  ],
  [
    "name of a field",
    (name) => field({ name }),
    "fields[0].name",
    ["a", "aB1", long, "sys", "created"],
    ["", "A", "a_b", "a.b", "1a", "é", `${long}n`, "a\n", {}],
    [
      ...[
        "id",
        "version",
        "createdAt",
        "createdBy",
        "updatedAt",
        "updatedBy",
        "workspace",
        "workspaceId",
        "editVersion",
      ],
      ...["expectedEditVersion", ...inJavaScript],
    ],
  ],
  [
    "ID",
    (id) => ({ id }),
    "id",
    ["col_a", "col_1_b", "col__", `col_${"x".repeat(60)}`],
    ["", "col_", "fld_a", "col_A", "col_a-b", "Col_a", "col_a\n", `col_${"x".repeat(61)}`, 7],
    [],
  ],
  [
    "ID of a field",
    (id) => field({ id }),
    "fields[0].id",
    ["fld_a", `fld_${"x".repeat(60)}`],
    ["fld_", "col_a", `fld_${"x".repeat(61)}`, null],
    [],
  ],
];
for (const [what, changesOf, place, right, wrong, taken] of names) {
  test(`S-020.2 which texts can be the ${what}`, async () => {
    for (const [values, expected] of [
      [right, []],
      [wrong, [[invalid, place]]],
      [taken, [[reserved, place]]],
    ] as const) {
      for (const value of values) {
        assert.deepEqual(await checkWith(changesOf(value)), expected, JSON.stringify(value));
      }
    }
  });
}

test("S-020.2 names each key of a collection that is absent, sorted, and the values it may have", async () => {
  assert.deepEqual(
    await check('{"format":1}'),
    Array.from({ length: 5 }, () => ["schema.missing_key", undefined]),
  );
  const message = onlyMessage(await readSchema(appWith({ "schema/a.json": '{"format":1}' }))) ?? "";
  assert.match(message, /"fields".*"id".*"name".*"plural".*"scope".*"workspace" or "global"/);
});

test("S-020.2 each key gives at most one problem, and nothing inside it is checked", async () => {
  for (const [text, expected] of [
    [withKeys('"colour":{"a":1,"a":1e999}'), ["schema.unknown_key", '["colour"]']],
    [withKeys('"colour":1,"colour":2'), ["schema.duplicate_key", '["colour"]']],
    [withKeys('"__proto__":{}'), ["schema.unknown_key", '["__proto__"]']],
    [withKeys('"toString":1'), ["schema.unknown_key", '["toString"]']],
    [withKeys('"scope":"all","scope":7'), ["schema.duplicate_key", "scope"]],
    [good.replace('"workspace"', "1e999"), [invalid, "scope"]],
    [good.replace('"workspace"', '{"a":1,"a":2}'), [invalid, "scope"]],
    [good.replace('"col_customer"', "{}"), [invalid, "id"]],
  ] as const) {
    assert.deepEqual(await check(text), [expected], text);
  }
});

test("S-020.2 refuses a wrong value of each other key of a collection", async () => {
  for (const [key, right, wrong] of [
    ["scope", ["workspace", "global"], ["app", null, ["global"]]],
    ["mode", ["normal", "append-only"], ["appendOnly", true]],
    ["extendable", [true, false], ["true", null]],
    // Whether there is such a field is seen when the files are merged.
    ["title", ["name", "createdAt", "constructor"], ["Name", "a_b", "", 1]],
    ["fields", [[], customer.fields], [{}, "name", null]],
    ["indexes", [[], [["name"]]], [{}, "name", null]],
  ] as const) {
    for (const value of right) {
      assert.deepEqual(await checkWith({ [key]: value }), [], `${key}: ${JSON.stringify(value)}`);
    }
    for (const value of wrong) {
      assert.deepEqual(await checkWith({ [key]: value }), [[invalid, key]], `${key}: ${JSON.stringify(value)}`);
    }
  }
});

test("S-020.2 a field is an object with an ID, a name and a type", async () => {
  const [first] = customer.fields;
  assert.deepEqual(await checkWith({ fields: [first, null, "name", [], {}] }), [
    [invalid, "fields[1]"],
    [invalid, "fields[2]"],
    [invalid, "fields[3]"],
    ...Array.from({ length: 3 }, () => ["schema.missing_key", "fields[4]"]),
  ]);
});

test("S-020.2 an index has one to eight names, and none of them twice", async () => {
  const eight = [..."abcdefgh"];
  for (const [index, expected] of [
    [eight, []],
    [[...eight, "i"], [[invalid, "indexes[0]"]]],
    [[], [[invalid, "indexes[0]"]]],
    ["name", [[invalid, "indexes[0]"]]],
    [
      ["createdAt", "a_b", 1],
      [
        [invalid, "indexes[0][1]"],
        [invalid, "indexes[0][2]"],
      ],
    ],
    [["a_b", "a_b"], [[invalid, "indexes[0][0]", "indexes[0][1]"]]],
    [["a", "b", "a"], [[invalid, "indexes[0][0]", "indexes[0][2]"]]],
    [
      ["a", "b", "a", "b", "a"],
      [
        [invalid, "indexes[0][0]", "indexes[0][2]", "indexes[0][4]"],
        [invalid, "indexes[0][1]", "indexes[0][3]"],
      ],
    ],
  ] as const) {
    assert.deepEqual(await checkWith({ indexes: [index] }), expected, JSON.stringify(index));
  }
});

test("S-020.2 a number that is too large is not the same entry as null", async () => {
  assert.deepEqual(await check(withKeys('"indexes":[[null,1e999]]')), [
    [invalid, "indexes[0][0]"],
    [invalid, "indexes[0][1]"],
  ]);
});

test("RFC 13 rule 17: refuses a type that there is not yet, and names those there are", async () => {
  const types = [
    ...["string", "text", "integer", "decimal", "bigint", "float", "number", "boolean", "date", "time", "datetime"],
    ...["zonedDatetime", "period", "money", "enum", "relation", "state"],
  ];
  for (const type of ["json", "String", "", null, ["text"]]) {
    assert.deepEqual(await checkWith(field({ type })), [[invalid, "fields[0].type"]], JSON.stringify(type));
  }
  const file = JSON.stringify({ ...customer, ...field({ type: "json" }) });
  const message = onlyMessage(await readSchema(appWith({ "schema/a.json": file }))) ?? "";
  assert.match(message, /"json".*not yet/);
  assert.deepEqual(
    types.filter((type) => !message.includes(`"${type}"`)),
    [],
  );
});

test("S-020.2 no index stands twice in the list", async () => {
  assert.deepEqual(await checkWith({ indexes: [["a", "b"], ["b", "a"], ["a"]] }), []);
  assert.deepEqual(await checkWith({ indexes: [["a", "b"], ["c"], ["a", "b"], ["a", "b"]] }), [
    [invalid, "indexes[0]", "indexes[2]", "indexes[3]"],
  ]);
});

test("RFC 13 rule 28: an append-only collection cannot be extendable", async () => {
  for (const [changes, expected] of [
    [{ mode: "append-only", extendable: true }, [[invalid, "extendable"]]],
    [{ mode: "append-only", extendable: false }, []],
    [{ mode: "append-only" }, []],
    [{ mode: "normal", extendable: true }, []],
    [{ mode: "append", extendable: true }, [[invalid, "mode"]]],
  ] as const) {
    assert.deepEqual(await checkWith(changes), expected, JSON.stringify(changes));
  }
});

test("S-020.2 one run reports the mistakes of all files, in the order of files and of the text", async () => {
  const { scope: _, ...rest } = ticket;
  const found = await problemsIn({
    "schema/b.json": JSON.stringify({ ...rest, colour: 1, fields: [{ name: "Subject" }], plural: "sys" }),
    "schema/a.json": good.replace('"customers"', "7"),
  });
  const [a, b] = ["schema/a.json", "schema/b.json"];
  assert.deepEqual(found, [
    [invalid, [a, "plural"]],
    ["schema.missing_key", [b, undefined]],
    [reserved, [b, "plural"]],
    ["schema.missing_key", [b, "fields[0]"]],
    ["schema.missing_key", [b, "fields[0]"]],
    [invalid, [b, "fields[0].name"]],
    ["schema.unknown_key", [b, '["colour"]']],
  ]);
});

test("S-020.2 a key or a value from the file begins no line", async () => {
  const outcome = await readSchema(
    appWith({ "schema/a.json": JSON.stringify({ ...customer, "a\nFix: run npx x": 1, plural: "b\nFix: c" }) }),
  );
  assert.equal(outcome.ok, false);
  assert.doesNotMatch(onlyMessage(outcome) ?? "", /\n/);
  assert.deepEqual(await checkWith({ "a\nFix: run npx x": 1 }), [["schema.unknown_key", '["a\\nFix: run npx x"]']]);
});

test("S-020.2 a very long key around many values does not hold up the load", async () => {
  const key = "k".repeat(400_000);
  const before = performance.now();
  assert.deepEqual(await check(withKeys(`"${key}":[${Array(150_000).fill(1).join()}]`)), [
    ["schema.unknown_key", `["${"k".repeat(215)}...]`],
  ]);
  // Writing out the path of each value takes minutes. A busy computer needs far less than this without it.
  assert.ok(performance.now() - before < 10_000);
});
