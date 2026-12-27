import assert from "node:assert/strict";
import { test } from "node:test";
import { customer, exampleFiles } from "./fixtures/example-app.ts";
import { collection, type Files, merge, problemsOf } from "./support/merge-files.ts";

const [sameId, sameName] = ["schema.duplicate_id", "schema.duplicate_name"];
const text = (id: string, name: string) => ({ id, name, type: "text", personal: false });
const state = (id: string, name: string, stateId: string) => ({
  ...{ id, name, type: "state", personal: false, initial: "x", transitions: [] },
  states: [{ id: stateId, name: "x", category: "new" }],
});
/** One collection with these fields. */
const one = (fields: object[]): Files => ({ "schema/a.json": collection("a", fields) });
/** The second file is the first with these changes. */
const copied = (changes: object, fields: object[] = [text("fld_1", "one"), state("fld_2", "two", "st_1")]): Files => {
  const first = { ...collection("a", fields), title: "one" };
  return { "schema/a.json": first, "schema/b.json": { ...first, ...changes } };
};

test("S-021.3 refuses an ID, a name or a plural that stands twice", () => {
  const cases: [what: string, files: Files, ...problems: string[][]][] = [
    [
      "the ID of a field in two files",
      {
        "schema/a.json": collection("a", [text("fld_1", "x")]),
        "schema/b.json": collection("b", [text("fld_1", "y")]),
      },
      [sameId, "schema/a.json", "fields[0].id", "schema/b.json", "fields[0].id"],
    ],
    [
      "the ID of a field in one file",
      one([text("fld_1", "x"), text("fld_1", "y")]),
      [sameId, "schema/a.json", "fields[0].id", "schema/a.json", "fields[1].id"],
    ],
    [
      "the ID and the name of a field: only the ID",
      one([text("fld_1", "x"), text("fld_1", "x")]),
      [sameId, "schema/a.json", "fields[0].id", "schema/a.json", "fields[1].id"],
    ],
    [
      "the ID of a state in two fields",
      one([state("fld_1", "x", "st_1"), state("fld_2", "y", "st_1")]),
      [sameId, "schema/a.json", "fields[0].states[0].id", "schema/a.json", "fields[1].states[0].id"],
    ],
    ["a copied file", copied({}), [sameId, "schema/a.json", "id", "schema/b.json", "id"]],
    [
      "a copied file with another name and plural",
      copied({ name: "b", plural: "bs" }),
      [sameId, "schema/a.json", "id", "schema/b.json", "id"],
    ],
    [
      "a copied file with a new ID: its name, its plural and what is in it",
      copied({ id: "col_b" }),
      [sameName, "schema/a.json", "name", "schema/b.json", "name"],
      [sameName, "schema/a.json", "plural", "schema/b.json", "plural"],
      [sameId, "schema/a.json", "fields[0].id", "schema/b.json", "fields[0].id"],
      [sameId, "schema/a.json", "fields[1].id", "schema/b.json", "fields[1].id"],
      [sameId, "schema/a.json", "fields[1].states[0].id", "schema/b.json", "fields[1].states[0].id"],
    ],
    [
      "a plural",
      { "schema/a.json": collection("a", []), "schema/b.json": collection("b", [], { plural: "as" }) },
      [sameName, "schema/a.json", "plural", "schema/b.json", "plural"],
    ],
    [
      "the name of a field",
      one([text("fld_1", "x"), text("fld_2", "x")]),
      [sameName, "schema/a.json", "fields[0].name", "schema/a.json", "fields[1].name"],
    ],
  ];
  for (const [what, files, ...problems] of cases) {
    assert.deepEqual(problemsOf(files), problems, what);
  }
});

test("what stands three times is one problem with three places", () => {
  const files = ["a", "b", "c"].map(
    (name) => [`schema/${name}.json`, collection(name, [text("fld_1", name)])] as const,
  );
  const places = (place: string) => files.flatMap(([file]) => [file, place]);
  assert.deepEqual(problemsOf(Object.fromEntries(files)), [[sameId, ...places("fields[0].id")]]);
  const sameNames = files.map(([file], index) => [file, { ...collection("a", []), id: `col_${index}` }] as const);
  assert.deepEqual(problemsOf(Object.fromEntries(sameNames)), [
    [sameName, ...places("name")],
    [sameName, ...places("plural")],
  ]);
});

test("an ID in a file, in its copy and in another file names all three", () => {
  const files = { ...copied({}), "schema/c.json": collection("c", [text("fld_1", "x")]) };
  assert.deepEqual(problemsOf(files), [
    [sameId, "schema/a.json", "id", "schema/b.json", "id"],
    [sameId, ...["a", "b", "c"].flatMap((name) => [`schema/${name}.json`, "fields[0].id"])],
  ]);
});

const relation = (id: string, name: string) => ({
  ...{ id, name, type: "relation", target: "a", personal: false },
  inverse: `by${id.slice(4)}`,
});
const typed = (id: string, name: string, type: string) => ({ id, name, type, personal: false });

test("S-021.3 refuses two fields that would be stored under one name", () => {
  const cases: [what: string, fields: object[], ...problems: [code: string, ...fields: string[]][]][] = [
    ["a relation", [relation("fld_1", "team"), typed("fld_2", "teamId", "integer")], [sameName, "0.name", "1.name"]],
    [
      "a money",
      [typed("fld_1", "priceCurrency", "text"), typed("fld_2", "price", "money")],
      [sameName, "0.name", "1.name"],
    ],
    ["a period", [typed("fld_1", "stay", "period"), typed("fld_2", "stayEnd", "date")], [sameName, "0.name", "1.name"]],
    [
      "a time with its zone",
      [typed("fld_1", "at", "zonedDatetime"), typed("fld_2", "atUtc", "date")],
      [sameName, "0.name", "1.name"],
    ],
    [
      "two of its columns: one problem for each",
      [typed("fld_1", "stay", "period"), typed("fld_2", "stayEnd", "date"), typed("fld_3", "stayStart", "date")],
      [sameName, "0.name", "1.name"],
      [sameName, "0.name", "2.name"],
    ],
    [
      "the same ID too: only that",
      [relation("fld_1", "team"), typed("fld_1", "teamId", "integer")],
      [sameId, "0.id", "1.id"],
    ],
    [
      "the same name too: only that",
      [relation("fld_1", "team"), relation("fld_2", "team")],
      [sameName, "0.name", "1.name"],
    ],
    [
      "the same name, and a third field",
      [relation("fld_1", "team"), relation("fld_2", "team"), typed("fld_3", "teamId", "integer")],
      // At one place with one code: by the message.
      [sameName, "0.name", "1.name"],
      [sameName, "0.name", "1.name", "2.name"],
    ],
    ["names that only look alike", [typed("fld_1", "customerURL", "text"), typed("fld_2", "customerUrl", "text")]],
    ["the same in two types that add nothing alike", [relation("fld_1", "team"), typed("fld_2", "teamIds", "integer")]],
  ];
  for (const [what, fields, ...problems] of cases) {
    const expected = problems.map(([code, ...places]) => [
      code,
      ...places.flatMap((place) => ["schema/a.json", `fields[${place.replace(".", "].")}`]),
    ]);
    assert.deepEqual(problemsOf(one(fields)), expected, what);
  }
});

test("a target whose name stands twice is there", () => {
  const files = {
    "schema/a.json": collection("a", [], { plural: "one" }),
    "schema/b.json": { ...collection("a", []), id: "col_b" },
    "schema/c.json": collection("c", [relation("fld_1", "to")]),
  };
  assert.deepEqual(problemsOf(files), [[sameName, "schema/a.json", "name", "schema/b.json", "name"]]);
});

test("S-021.3 one run reports three clashes, in one order for every order of the files", () => {
  const files: [string, object][] = [
    ["schema/a.json", collection("a", [text("fld_1", "x"), text("fld_2", "x")])],
    ["schema/b.json", collection("b", [text("fld_3", "x")], { plural: "as" })],
    ["schema/c.json", { ...collection("b", [text("fld_3", "x")], { plural: "cs" }), id: "col_c" }],
  ];
  const [a, b, c] = files;
  assert(a && b && c);
  const first = merge(Object.fromEntries(files));
  assert.deepEqual(problemsOf(Object.fromEntries(files)), [
    [sameName, "schema/a.json", "plural", "schema/b.json", "plural"],
    [sameName, "schema/a.json", "fields[0].name", "schema/a.json", "fields[1].name"],
    [sameName, "schema/b.json", "name", "schema/c.json", "name"],
    [sameId, "schema/b.json", "fields[0].id", "schema/c.json", "fields[0].id"],
  ]);
  for (const order of [
    [c, b, a],
    [b, a, c],
    [c, a, b],
  ]) {
    assert.deepEqual(merge(Object.fromEntries(order)), first);
  }
});

test("two collections with one name and different scopes give one outcome for every order of the files", () => {
  const files: [string, object][] = [
    ["schema/a.json", collection("a", [], { scope: "global" })],
    ["schema/b.json", { ...collection("a", []), id: "col_b" }],
    ["schema/c.json", collection("c", [relation("fld_1", "to")], { scope: "global" })],
  ];
  assert.deepEqual(merge(Object.fromEntries(files.toReversed())), merge(Object.fromEntries(files)));
});

test("a clash says what stands twice, and for what", () => {
  const nickname = { id: "fld_tk_sub", name: "nickname", type: "text", personal: true };
  const cases: [files: Files, message: string, fix: string][] = [
    // The example of RFC 13.
    [
      { ...exampleFiles, "schema/customer.json": { ...customer, fields: [...customer.fields, nickname] } },
      'fld_tk_sub is used twice: for "nickname" and for "subject".',
      "give the newer one a new ID.",
    ],
    [
      one([text("fld_1", "x"), text("fld_1", "y"), text("fld_1", "z")]),
      'fld_1 is used 3 times: for "x", "y", "z".',
      "give the newer ones new IDs.",
    ],
    [
      { ...exampleFiles, "schema/z.json": collection("ticket", [], { plural: "zs" }) },
      '2 collections have the name "ticket".',
      "rename one of them.",
    ],
    [
      { "schema/a.json": collection("a", []), "schema/b.json": collection("b", [], { plural: "as" }) },
      '2 collections have the plural "as".',
      "rename one of them.",
    ],
    [
      one([text("fld_1", "x"), text("fld_2", "x")]),
      '2 fields of this collection have the name "x".',
      "rename one of them.",
    ],
    [
      one([relation("fld_1", "team"), typed("fld_2", "teamId", "integer")]),
      'These fields would be stored under one name, "team_id": "team", "teamId".',
      "rename one of them.",
    ],
  ];
  for (const [files, message, fix] of cases) {
    const outcome = merge(files);
    assert.deepEqual(outcome.ok ? [] : outcome.problems.map((problem) => [problem.message, problem.fix]), [
      [message, fix],
    ]);
  }
});

test("S-021.3 a file that was copied without a change names the other file and all that has to be new", () => {
  const textsOf = (files: Files) => {
    const outcome = merge(files);
    return outcome.ok ? [] : outcome.problems.map(({ message, fix }) => [message, fix]);
  };
  assert.deepEqual(textsOf(copied({})), [
    [
      'schema/a.json and schema/b.json have the same ID, col_a, and the same name, "a".',
      "give the newer one an ID, a name and a plural of its own, and each of its fields a new ID.",
    ],
  ]);
  assert.deepEqual(textsOf(copied({ name: "b", plural: "bs" })), [
    ['col_a is used twice: for "a" and for "b".', "give the newer one a new ID."],
  ]);
});
