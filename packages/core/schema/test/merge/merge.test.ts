import assert from "node:assert/strict";
import { test } from "node:test";
import { type Model, mergeSchema, readSchema } from "@unpublished/schema";
import { appWith } from "../support/schema-folders.ts";
import { customer, exampleFiles, exampleModel } from "./fixtures/example-app.ts";
import { collection, type Files, merge, modelOf, orders } from "./support/merge-files.ts";

test("S-021.1 gives the model of the example app, the same from every folder", async () => {
  const texts = Object.entries(exampleFiles).map(([file, value]) => [file, JSON.stringify(value)]);
  for (const _ of ["one folder", "another folder"]) {
    const read = await readSchema(appWith(Object.fromEntries(texts)));
    assert(read.ok);
    const outcome = mergeSchema(read.version, []);
    assert.deepEqual(outcome.ok && outcome.model, exampleModel);
  }
});

test("S-021.1 gives the same model for every order of the files", () => {
  for (const files of orders(Object.entries(exampleFiles))) {
    assert.deepEqual(modelOf(Object.fromEntries(files)), exampleModel);
  }
});

test("an app without files gives a model that holds only what the core brings, and a member has a name (RFC 50 rules 1 and 3)", () => {
  const { hash: _, ...model } = modelOf({});
  const member = {
    ...{ owner: "core", id: "col_member", name: "core.member", plural: "members", scope: "workspace", mode: "normal" },
    ...{ extendable: false, title: { owner: "core", id: "fld_name" }, indexes: [], pointedAtBy: [] },
    fields: [
      {
        ...{ owner: "core", id: "fld_name", name: "name", type: "string", max: 512 },
        ...{ required: false, unique: false, personal: true },
      },
    ],
  };
  assert.deepEqual(model, { format: 1, collections: [], core: [member] });
});

const plan = collection("plan", [], { scope: "global" });
/** The model of one collection with this field, and what the model holds for that field. */
function withField(field: object, rest: object = {}) {
  const whole = { id: "fld_a", name: "a", ...field };
  const model = modelOf({
    "schema/note.json": collection("note", [whole, { id: "fld_z", name: "z", type: "text" }], rest),
    "schema/person.json": collection("person", []),
    "schema/plan.json": plan,
  });
  return { model, field: model.collections[0]?.fields[0] };
}

const [own, value, both] = [
  { owner: "app", id: "fld_a", name: "a" },
  { required: false },
  { required: false, unique: false },
];
const money = { amount: "1.50", currency: "EUR" };
const states = [{ id: "st_x", name: "x", category: "new" }];

test("each type of a field stands in the model with its settings, and nothing that no file says", () => {
  const cases: [field: object, expected: object][] = [
    [{ type: "string" }, { ...both, max: 512 }],
    [{ type: "text" }, value],
    [{ type: "integer" }, both],
    [
      { type: "integer", min: 0, max: 5, default: 0 },
      { ...both, min: 0, max: 5, default: 0 },
    ],
    [
      { type: "decimal", precision: 5, scale: 2 },
      { ...both, precision: 5, scale: 2 },
    ],
    [{ type: "bigint" }, both],
    [{ type: "float" }, value],
    [{ type: "number" }, { unique: false }],
    [
      { type: "boolean", default: false },
      { ...value, default: false },
    ],
    [{ type: "date" }, both],
    [{ type: "time" }, both],
    [{ type: "datetime" }, both],
    [{ type: "zonedDatetime" }, value],
    [{ type: "period" }, value],
    [
      { type: "money", default: money },
      { ...value, default: money },
    ],
    [
      { type: "enum", options: ["b", "a"] },
      { ...both, options: ["b", "a"] },
    ],
    [
      { type: "relation", target: "person" },
      { ...both, target: { owner: "app", id: "col_person" }, global: false, onDelete: "restrict" },
    ],
    // S-021.4: a record that every workspace sees is never deleted, so the model holds no rule for it.
    [
      { type: "relation", target: "plan" },
      { ...both, target: { owner: "app", id: "col_plan" }, global: true },
    ],
    [
      { type: "state", initial: "x", states, transitions: [] },
      { initial: { owner: "app", id: "st_x" }, states: [{ ...states[0], effects: [] }], transitions: [] },
    ],
  ];
  for (const [field, expected] of cases) {
    assert.deepEqual(withField(field).field, { ...own, ...field, ...expected }, JSON.stringify(field));
  }
});

test("S-021.1 a default that is written out gives the same model and hash as one left out", () => {
  const state = { type: "state", initial: "x", states, transitions: [{ action: "go", from: ["x"], to: "x" }] };
  const inState = (key: "states" | "transitions", rest: object) => ({
    ...state,
    [key]: [{ ...state[key][0], ...rest }],
  });
  const cases: [what: string, field: object, written: object, rest?: object, writtenRest?: object][] = [
    ["mode", {}, {}, {}, { mode: "normal" }],
    ["extendable", {}, {}, {}, { extendable: true }],
    ["extendable, append-only", {}, {}, { mode: "append-only" }, { extendable: false }],
    ["indexes", {}, {}, {}, { indexes: [] }],
    ["max", {}, { max: 512 }],
    ["required", {}, { required: false }],
    ["unique", {}, { unique: false }],
    ["onDelete", { type: "relation", target: "person" }, { onDelete: "restrict" }],
    ["many", { type: "relation", target: "person" }, { many: false }],
    ["effects", state, inState("states", { effects: [] })],
    ["require", state, inState("transitions", { require: [] })],
  ];
  for (const [what, field, written, rest = {}, writtenRest = {}] of cases) {
    const short = withField({ type: "string", ...field }, rest).model;
    const long = withField({ type: "string", ...field, ...written }, { ...rest, ...writtenRest }).model;
    assert.deepEqual(long, short, what);
  }
});

test("S-021.7 a field that does not say whether it is personal differs from both answers", () => {
  const models = [{}, { personal: true }, { personal: false }].map((rest) => withField({ type: "text", ...rest }));
  assert.deepEqual(
    models.map(({ field }) => field),
    [
      { ...own, type: "text", ...value },
      { ...own, type: "text", ...value, personal: true },
      { ...own, type: "text", ...value, personal: false },
    ],
  );
  assert.equal(new Set(models.map(({ model }) => model.hash)).size, 3);
});

test("S-021.1 a change of a name, a setting or an option gives another hash", () => {
  const field = { type: "enum", options: ["x", "y"] };
  const changes = [{}, { name: "b" }, { required: true }, { options: ["x", "z"] }, { options: ["y", "x"] }];
  const hashes = changes.map((change) => withField({ ...field, ...change }).model.hash);
  assert.equal(new Set(hashes).size, changes.length);
});

test("S-021.2 a new name of a field, a state or a collection changes only that name and the hash", () => {
  /** Puts the new name wherever the old one stands as a whole text. */
  const renamed = (files: Files, name: string, next: string): Files =>
    JSON.parse(JSON.stringify(files).replaceAll(`"${name}"`, `"${next}"`));
  const cases: [name: string, next: string][] = [
    ["resolution", "outcome"],
    ["waiting", "paused"],
    ["requester", "askedBy"],
    ["customer", "client"], // It stays the first in the order of the names.
  ];
  for (const [name, next] of cases) {
    // "waiting" is also a category, which no one can rename.
    const files = renamed(exampleFiles, name, next);
    const restored = JSON.parse(JSON.stringify(files).replaceAll(`"category":"${next}"`, `"category":"${name}"`));
    const model = modelOf(restored);
    const expected = JSON.parse(JSON.stringify(exampleModel).replace(`"name":"${name}"`, `"name":"${next}"`));
    assert.deepEqual(model, { ...expected, hash: model.hash }, name);
    assert.notEqual(model.hash, exampleModel.hash, name);
  }
});

test("a collection lists what points to it by the names of the collections, then as their fields stand", () => {
  const to = (id: string, name: string) => ({ id, name, type: "relation", target: "hub" });
  // The files and the IDs have another order than the names.
  const model = modelOf({
    "schema/1.json": { ...collection("zoo", [to("fld_1", "first")]), id: "col_0" },
    "schema/2.json": collection("hub", [{ ...to("fld_2", "parent"), inverse: "children" }]),
    "schema/3.json": {
      ...collection("ant", [{ ...to("fld_9", "b"), inverse: "bees" }, to("fld_3", "a")]),
      id: "col_z",
    },
  });
  const ref = (id: string) => ({ owner: "app", id });
  assert.deepEqual(
    model.collections.map(({ name, pointedAtBy }) => [name, pointedAtBy]),
    [
      ["ant", []],
      [
        "hub",
        [
          { collection: ref("col_z"), field: ref("fld_9"), inverse: "bees" },
          { collection: ref("col_z"), field: ref("fld_3") },
          { collection: ref("col_hub"), field: ref("fld_2"), inverse: "children" },
          { collection: ref("col_0"), field: ref("fld_1") },
        ],
      ],
      ["zoo", []],
    ],
  );
});

test("nobody can change a model, at any depth", () => {
  const check = (part: unknown, place: string) => {
    if (typeof part === "object" && part !== null) {
      assert(Object.isFrozen(part), place);
      for (const [key, inner] of Object.entries(part)) {
        check(inner, `${place}.${key}`);
      }
    }
  };
  const model: Model = modelOf(exampleFiles);
  check(model, "model");
});

test("S-021.5 with one mistake there is no model, although the other files are right", () => {
  const { warnings: _, ...outcome } = merge({
    ...exampleFiles,
    "schema/customer.json": { ...customer, title: "nickname" },
  });
  assert.deepEqual(outcome, {
    ok: false,
    problems: [
      {
        code: "schema.unknown_field",
        message: '"nickname" is no field of this collection. These are its fields: "name", "vip".',
        where: [{ file: "schema/customer.json", place: "title" }],
        fix: "write one of these.",
      },
    ],
  });
});
