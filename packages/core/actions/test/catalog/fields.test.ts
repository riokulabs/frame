import assert from "node:assert/strict";
import { test } from "node:test";
import { choice, id, money, state, string, target, text } from "@unpublished/contracts";
import { field } from "../fixtures/helpdesk-catalog.ts";
import { assertRefused, entryOf, least, problemsOf, trapped } from "../support/good-catalog.ts";

test("RFC 14 rules 7, 8, 59 to 61: the settings and marks of a field", () => {
  const cases: [side: "input" | "output", given: unknown, expected: object][] = [
    ["input", string(), field("string", { max: 512 })],
    ["input", string({ max: 5, required: true, default: "a" }), field("string", { max: 5, default: "a" }, "notEmpty")],
    ["input", text({ default: "" }), field("text", { default: "" })],
    [
      "input",
      { type: "integer", settings: { min: 3, max: 3, default: 3 } },
      field("integer", { min: 3, max: 3, default: 3 }),
    ],
    ["input", { type: "decimal", settings: { precision: 2, scale: 2 } }, field("decimal", { precision: 2, scale: 2 })],
    ["input", { type: "float", settings: { required: undefined, default: undefined } }, field("float", {})],
    ["input", Object.assign(Object.create(null), text()), field("text", {})],
    ["input", { type: "decimal", settings: { precision: 1, scale: 0 } }, field("decimal", { precision: 1, scale: 0 })],
    // A character that takes two places in JavaScript counts once.
    ["input", choice({ options: ["😀".repeat(64)] }), field("enum", { options: ["😀".repeat(64)] })],
    ["input", id("customer", { required: true }), field("id", { collection: "customer" }, "required")],
    ["output", text({ required: true }), field("text", {}, "required")],
    ["output", { type: "number", settings: {} }, field("number", {})],
    [
      "output",
      state("ticket.status", { required: true }),
      field("state", { field: "ticket.status", states: ["open", "waiting", "closed"] }, "required"),
    ],
  ];
  for (const [side, given, expected] of cases) {
    assert.deepEqual(entryOf({ [side]: { a: given, none: undefined } })[side], { a: expected });
  }
  assert.deepEqual(Object.keys(entryOf({ input: { id: text() }, output: { id: text(), version: text() } }).output), [
    "id",
    "version",
  ]);
});

const wrong: [what: string, changes: object, ...places: string[]][] = [
  [
    "getters in a list and in fields",
    {
      input: {
        b: trapped(text(), "settings"),
        c: { type: "text", settings: trapped({}, "required") },
        d: { type: "text", settings: trapped({}, "default") },
      },
      emits: trapped(["x"], 0),
    },
    "input.b.settings",
    "input.c.required",
    "input.d.default",
    "emits[0]",
  ],
  ["a getter as a field", { input: trapped({}, "a") }, "input.a"],
  [
    "names of fields",
    { input: { "a b": text(), Body: text(), toString: text() }, output: { createdAt: text() } },
    'input["a b"]',
    'input["Body"]',
    "input.toString",
    "output.createdAt",
  ],
  [
    "what is no field",
    {
      input: {
        a: 5,
        b: {},
        c: { type: "relation", settings: {} },
        d: { ...text(), colour: 1 },
        e: { type: "file", settings: {} },
      },
    },
    "input.a",
    "input.b.type",
    "input.b.settings",
    "input.c.type",
    "input.d.colour",
    "input.e.type",
  ],
  [
    "types of the output in the input",
    { input: { a: state("ticket.status"), b: { type: "number", settings: {} } } },
    "input.a",
    "input.b",
  ],
  [
    "settings that belong elsewhere",
    {
      input: { a: text({ unique: true } as object), b: id("ticket", { default: "x", new: true } as object) },
      output: { c: text({ default: "x" }), d: target("ticket") },
    },
    "input.a.unique",
    "input.b.default",
    "input.b.new",
    "output.c.default",
    "output.d.target",
  ],
  [
    "wrong settings",
    {
      input: {
        a: string({ max: 0 }),
        b: string({ max: 513 }),
        c: { type: "integer", settings: { min: 2, max: 1 } },
        d: { type: "integer", settings: { min: 1.5 } },
      },
    },
    "input.a.max",
    "input.b.max",
    "input.c.max",
    "input.d.min",
  ],
  [
    "wrong decimals",
    {
      input: {
        a: { type: "decimal", settings: {} },
        b: { type: "decimal", settings: { precision: 39, scale: 0 } },
        c: { type: "decimal", settings: { precision: 2, scale: 3 } },
        d: { type: "decimal", settings: { precision: 0, scale: -1 } },
      },
    },
    "input.a.precision",
    "input.a.scale",
    "input.b.precision",
    "input.c.scale",
    "input.d.precision",
    "input.d.scale",
  ],
  [
    "wrong options",
    {
      input: {
        a: choice({ options: [] }),
        b: choice({ options: ["x", "", "x", "é".normalize("NFD"), "y".repeat(65), "\ud800", "a\0"] }),
      },
    },
    "input.a.options",
    "input.b.options[1]",
    "input.b.options[2]",
    "input.b.options[3]",
    "input.b.options[4]",
    "input.b.options[5]",
    "input.b.options[6]",
  ],
  [
    "wrong links",
    {
      input: { a: { type: "id", settings: { target: false, asRole: false } } },
      output: { b: state("status"), c: id("ticket", { asRole: true }) },
    },
    "input.a.collection",
    "input.a.target",
    "input.a.asRole",
    "output.b.field",
    "output.c.asRole",
  ],
  [
    "wrong defaults",
    {
      input: {
        a: string({ max: 2, default: "abc" }),
        b: text({ required: true, default: "" }),
        c: choice({ options: ["x"], default: "y" }),
        d: money({ default: trapped({ currency: "EUR" }, "amount") as never }),
        e: text({ default: null as never }),
      },
    },
    "input.a.default",
    "input.b.default",
    "input.c.default",
    "input.d.default",
    "input.e.default",
  ],
  [
    "a default beside a wrong limit only when it does not depend on that",
    {
      input: {
        a: string({ max: 0, default: 5 as never }),
        b: string({ max: 2, colour: 1, default: 5 } as never),
        c: string({ default: 5 as never }),
        d: { type: "integer", settings: { min: 2, max: 1, default: "x" } },
        e: { type: "decimal", settings: { scale: 1, default: "x" } },
        f: choice({ options: ["", "x"], default: "y" }),
      },
    },
    "input.a.max",
    "input.b.default",
    "input.b.colour",
    "input.c.default",
    "input.d.max",
    "input.e.precision",
    "input.f.options[0]",
  ],
];
for (const [what, changes, ...places] of wrong) {
  test(`S-022.2 refuses ${what}`, () => assertRefused(changes, places));
}

test("RFC 14 rule 6: an input field cannot have a name of the framework", () => {
  const names = ["version", "expectedEditVersion", "createdAt", "restricted"];
  assert.deepEqual(
    problemsOf({ ...least, input: Object.fromEntries(names.map((name) => [name, 5])) }),
    names.map((name) => ({
      code: "action.reserved_name",
      actions: ["ticket.test"],
      message: `input.${name} belongs to the framework.`,
      fix: "choose another name.",
      where: [`app: ticket.test: input.${name}`],
    })),
  );
});

test("RFC 14 rules 4 and 6: the text says that a name is reserved, and not only that its form is wrong", () => {
  const textsOf = (changes: object) =>
    problemsOf({ ...least, ...changes }).map(({ code, message, fix }) => [code, message, fix]);
  const reserved = (what: string) => ["action.invalid_definition", what, "choose another name."];
  assert.deepEqual(
    textsOf({ input: { toString: text(), Body: text() }, output: { createdAt: text(), valueOf: text() } }),
    [
      reserved("input.toString is a reserved name."),
      [
        "action.invalid_definition",
        'input["Body"] has a name that cannot stand here.',
        "write at most 40 letters and digits that begin with a small letter, and no name that the framework or JavaScript uses.",
      ],
      reserved("output.createdAt is a reserved name."),
      reserved("output.valueOf is a reserved name."),
    ],
  );
  for (const verb of ["toString", "createdAt"]) {
    assert.deepEqual(textsOf({ name: `ticket.${verb}` }), [reserved("name has a reserved name behind its last dot.")]);
  }
  for (const name of ["toString", "ticket.Reply"]) {
    assert.equal(textsOf({ name })[0]?.[1], `name is "${name}", and no action can have that name.`);
  }
});
