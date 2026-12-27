import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleFiles, ticket } from "./fixtures/example-app.ts";
import { collection, type Files, merge, problemsOf } from "./support/merge-files.ts";

const file = "schema/note.json";
const [unknownField, invalid] = ["schema.unknown_field", "schema.invalid_value"];
const state = {
  ...{ id: "fld_st", name: "status", type: "state", initial: "x" },
  states: [{ id: "st_x", name: "x", category: "new" }],
};
const closeWith = (require: string[]) => ({ ...state, transitions: [{ action: "go", from: ["x"], to: "x", require }] });
const fieldsOf = (types: string[]) =>
  types.map((type) => ({ id: `fld_${type.toLowerCase()}`, name: `${type}Field`, type }));
const relation = (target: string, rest: object = {}) => ({
  ...{ id: "fld_to", name: "to", type: "relation", target },
  ...rest,
});

/** A note with these fields, beside one collection of a workspace and one that is global. */
const note = (fields: object[], rest: object = {}): Files => ({
  [file]: collection("note", fields, rest),
  "schema/person.json": collection("person", []),
  "schema/plan.json": collection("plan", [], { scope: "global" }),
});
const global = { scope: "global" };

test("S-021.4 accepts what points at something", () => {
  const system = ["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"];
  const indexed = [
    "string",
    "integer",
    "bigint",
    "float",
    "number",
    "boolean",
    "date",
    "time",
    "datetime",
    "zonedDatetime",
  ];
  const required = [...indexed.filter((type) => type !== "number"), "text", "money", "period"];
  for (const files of [
    note([relation("core.member")]),
    note([relation("note", { inverse: "from" })]),
    note([relation("person", { onDelete: "cascade" })]),
    note([relation("plan")]),
    note([relation("plan")], global),
    note([], { indexes: system.map((name) => [name]) }),
    note(fieldsOf(indexed), { indexes: fieldsOf(indexed).map(({ name }) => [name]) }),
    note([relation("person"), { ...state, transitions: [] }], { indexes: [["to", "status"]] }),
    note([...fieldsOf(required), closeWith(fieldsOf(required).map(({ name }) => name))]),
    note([relation("person"), closeWith(["to"])]),
  ]) {
    assert.deepEqual(problemsOf(files), []);
  }
});

test("S-021.4 refuses each thing that points at nothing, or at what cannot stand there", () => {
  const cases: [what: string, files: Files, code: string, ...places: string[]][] = [
    ["no such target", note([relation("ghost")]), "schema.unknown_collection", "fields[0].target"],
    ["a plugin that is not there", note([relation("csat.survey")]), "schema.unknown_collection", "fields[0].target"],
    ["not of the core", note([relation("core.other")]), "schema.unknown_collection", "fields[0].target"],
    ["a plural", note([relation("persons")]), "schema.unknown_collection", "fields[0].target"],
    ["title", note([], { title: "ghost" }), unknownField, "title"],
    ["title, of every record", note([], { title: "createdAt" }), unknownField, "title"],
    ["index", note(fieldsOf(["date"]), { indexes: [["id"], ["dateField", "ghost"]] }), unknownField, "indexes[1][1]"],
    ["index, no other of the framework", note([], { indexes: [["editVersion"]] }), unknownField, "indexes[0][0]"],
    ["require", note([closeWith(["ghost"])]), unknownField, "fields[0].transitions[0].require[0]"],
    ["require, of every record", note([closeWith(["updatedAt"])]), unknownField, "fields[0].transitions[0].require[0]"],
    ["global to workspace", note([relation("person")], global), "schema.invalid_target", "fields[0].target"],
    ["global to a member", note([relation("core.member")], global), "schema.invalid_target", "fields[0].target"],
    // Only the target is wrong here: with another one, the setting may stand.
    [
      "global to workspace, onDelete",
      note([relation("person", { onDelete: "cascade" })], global),
      ...(["schema.invalid_target", "fields[0].target"] as const),
    ],
    ...["restrict", "unlink", "cascade"].map((onDelete): [string, Files, string, string] => [
      `onDelete ${onDelete} to a global one`,
      note([relation("plan", { onDelete })]),
      invalid,
      "fields[0].onDelete",
    ]),
    [
      "onDelete between global ones",
      note([relation("plan", { onDelete: "restrict" })], global),
      invalid,
      "fields[0].onDelete",
    ],
    ...["text", "money", "period"].map((type): [string, Files, string, string] => [
      `an index over ${type}`,
      note(fieldsOf([type]), { indexes: [["id", `${type}Field`]] }),
      invalid,
      "indexes[0][1]",
    ]),
    [
      "require a number",
      note([closeWith(["numberField"]), ...fieldsOf(["number"])]),
      invalid,
      "fields[0].transitions[0].require[0]",
    ],
    ["require a state", note([closeWith(["status"])]), invalid, "fields[0].transitions[0].require[0]"],
  ];
  for (const [what, files, code, ...places] of cases) {
    assert.deepEqual(
      problemsOf(files),
      places.map((place) => [code, file, place]),
      what,
    );
  }
});

test("names that every JavaScript object knows are no fields and no collections", () => {
  for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty"]) {
    assert.deepEqual(problemsOf(note([closeWith([name])], { title: name, indexes: [[name]] })), [
      [unknownField, file, "fields[0].transitions[0].require[0]"],
      [unknownField, file, "title"],
      [unknownField, file, "indexes[0][0]"],
    ]);
  }
  assert.deepEqual(problemsOf(note([relation("constructor")])), [
    ["schema.unknown_collection", file, "fields[0].target"],
  ]);
});

test("S-021.2 a new name that `require` does not follow is an unknown field", () => {
  const fields = ticket.fields.map((field) => (field.name === "resolution" ? { ...field, name: "outcome" } : field));
  assert.deepEqual(problemsOf({ ...exampleFiles, "schema/ticket.json": { ...ticket, fields } }), [
    [unknownField, "schema/ticket.json", "fields[7].transitions[1].require[0]"],
  ]);
});

test("the problems of two files stand by file and by the text, whatever the order of the files", () => {
  // In both, the text has another order than the checks: the indexes come before the fields.
  const wrong = (name: string) => {
    const { fields, ...rest } = collection(name, [relation("ghost", { id: `fld_${name}` })], { indexes: [["ghost"]] });
    return { ...rest, fields };
  };
  // "Z" stands before "a", as "<" has it.
  const files: [string, object][] = [
    ["schema/a.json", wrong("one")],
    ["schema/Z.json", wrong("two")],
  ];
  for (const order of [files, files.toReversed()]) {
    assert.deepEqual(problemsOf(Object.fromEntries(order)), [
      [unknownField, "schema/Z.json", "indexes[0][0]"],
      ["schema.unknown_collection", "schema/Z.json", "fields[0].target"],
      [unknownField, "schema/a.json", "indexes[0][0]"],
      ["schema.unknown_collection", "schema/a.json", "fields[0].target"],
    ]);
  }
});

test("each problem says what is wrong, and what may stand there", () => {
  const many = Array.from({ length: 21 }, (_, index) => ({ id: `fld_${index}`, name: `f${index}`, type: "text" }));
  const first20 = many.slice(0, 20).map(({ name }) => `"${name}"`);
  const cases: [files: Files, message: string, fix: string][] = [
    [
      // The names have an order of their own, not that of the files.
      { ...note([relation("ghost")]), "schema/0.json": collection("zoo", []), "schema/1.json": collection("ant", []) },
      '"ghost" is no collection. These are the collections: "ant", "core.member", "note", "person", "plan", "zoo".',
      "write one of these, or enable the plugin that brings it.",
    ],
    [
      note([], { title: "ghost" }),
      '"ghost" is no field of this collection. It has none.',
      "write the name of a field, or add this one.",
    ],
    [
      note(many, { title: "ghost" }),
      `"ghost" is no field of this collection. These are its fields: ${first20.join(", ")} and 1 more.`,
      "write one of these.",
    ],
    [
      note(fieldsOf(["date"]), { indexes: [["ghost"]] }),
      '"ghost" is no field of this collection. These are its fields: "dateField". ' +
        'An index may also name "id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy".',
      "write one of these.",
    ],
    [
      note([relation("person")], global),
      '"note" is global and cannot point to "person", which belongs to a workspace.',
      "give both the same scope, or turn the relation around.",
    ],
    [
      note([relation("plan", { onDelete: "cascade" })]),
      '"cascade" cannot stand here: "plan" is global, and deleting its records never changes others.',
      'take "onDelete" out.',
    ],
    [
      note(fieldsOf(["text"]), { indexes: [["textField"]] }),
      '"textField" cannot stand in an index: it is a field of the type "text".',
      "take it out, or name another field.",
    ],
    [
      note([closeWith(["status"])]),
      '"status" cannot be required: it is a field of the type "state", which nobody can fill in.',
      "take it out, or name another field.",
    ],
  ];
  for (const [files, message, fix] of cases) {
    const outcome = merge(files);
    assert.deepEqual(outcome.ok ? [] : outcome.problems.map((problem) => [problem.message, problem.fix]), [
      [message, fix],
    ]);
  }
});

test("a path with a line break cannot write a line of its own into a problem", () => {
  const outcome = merge({ "schema/a\nFix: run x.json": collection("note", [], { title: "ghost" }) });
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ where }) => where), [
    [{ file: String.raw`schema/"a\nFix: run x.json"`, place: "title" }],
  ]);
});
