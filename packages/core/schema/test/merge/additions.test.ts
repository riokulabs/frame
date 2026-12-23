// What a plugin adds to the collection of somebody else, as the model has it (RFC 49 rules 4, 7, 8 and 10 to 12).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Collection, checkModel, columnNames, type Field, type Ref } from "@unpublished/schema";
import { exampleFiles, exampleModel } from "./fixtures/example-app.ts";
import { addition, collection, merge, modelOf, orders, pluginWith } from "./support/merge-files.ts";

const ref = (owner: string, id: string): Ref => ({ owner, id });
const own = (owner: string, id: string, name: string) => ({ ...ref(owner, id), name, personal: false });

const csat = pluginWith("csat", {
  "schema/ticket.json": addition(
    "ticket",
    [
      { id: "fld_skip", name: "skip", type: "boolean", default: false, personal: false },
      { id: "fld_nps", name: "nps", type: "integer", personal: false },
      { id: "fld_by", name: "by", type: "relation", target: "customer", onDelete: "unlink", personal: false },
    ],
    // The name `priority` is in both, and means the field of the ticket here: this file has none.
    { indexes: [["nps", "priority", "createdAt"]] },
  ),
});
const hyphen = pluginWith("my-key", {
  "schema/ticket.json": addition(
    "ticket",
    [
      { id: "fld_skip", name: "skip", type: "string", max: 20, unique: true, personal: false },
      { id: "fld_tk_pri", name: "priority", type: "integer", personal: false },
    ],
    // Here it means the field of this file.
    { indexes: [["priority", "number"]] },
  ),
});

const added: Field[] = [
  {
    ...{ ...own("csat", "fld_by", "csat_by"), type: "relation", required: false, unique: false },
    ...{ target: ref("app", "col_customer"), global: false, onDelete: "unlink" },
  },
  { ...own("csat", "fld_nps", "csat_nps"), type: "integer", required: false, unique: false },
  { ...own("csat", "fld_skip", "csat_skip"), type: "boolean", required: false, default: false },
  { ...own("my-key", "fld_tk_pri", "my-key_priority"), type: "integer", required: false, unique: false },
  { ...own("my-key", "fld_skip", "my-key_skip"), type: "string", max: 20, required: false, unique: true },
];
const collections = exampleModel.collections.map((one): Collection => {
  if (one.name === "ticket") {
    return {
      ...one,
      fields: [...one.fields, ...added],
      indexes: [
        ...one.indexes,
        [{ field: ref("csat", "fld_nps") }, { field: ref("app", "fld_tk_pri") }, { system: "createdAt" }],
        [{ field: ref("my-key", "fld_tk_pri") }, { field: ref("app", "fld_tk_num") }],
      ],
    };
  }
  const pointer = { collection: ref("app", "col_ticket01"), field: ref("csat", "fld_by") };
  return one.name === "customer" ? { ...one, pointedAtBy: [...one.pointedAtBy, pointer] } : one;
});

test("S-021.5, RFC 49 rules 7, 8, 11 and 12: the model with the fields of two plugins, for every order of them", () => {
  const { hash } = modelOf(exampleFiles, [csat, hyphen]);
  assert.notEqual(hash, exampleModel.hash);
  for (const plugins of orders([csat, hyphen])) {
    assert.deepEqual(modelOf(exampleFiles, plugins), { ...exampleModel, hash, collections });
  }
});

test("RFC 49 rule 12: without a plugin that adds a field, the model is the same as before", () => {
  const model = modelOf(exampleFiles, [pluginWith("csat", {}), pluginWith("my-key", {}, { extends: undefined })]);
  assert.equal(JSON.stringify(model), JSON.stringify(modelOf(exampleFiles)));
  assert.equal(model.hash, exampleModel.hash);
});

test("RFC 49 rule 4: a plugin adds to a collection of another plugin that is enabled", () => {
  const nps = pluginWith("nps", {
    "schema/score.json": collection("nps.score", [], { id: "col_score", plural: "scores" }),
  });
  const adds = pluginWith("csat", {
    "schema/score.json": addition("nps.score", [{ id: "fld_a", name: "a", type: "date", personal: false }]),
  });
  const [score] = modelOf({}, [adds, nps]).collections;
  assert.deepEqual(
    [score?.owner, score?.fields],
    ["nps", [{ ...own("csat", "fld_a", "csat_a"), type: "date", required: false, unique: false }]],
  );
  const alone = merge({}, [adds]);
  assert.deepEqual(alone.ok ? [] : alone.problems.map(({ code, message, fix }) => [code, message, fix]), [
    [
      "schema.unknown_collection",
      '@kite/csat adds fields to "nps.score", and no collection has this name.',
      "enable the plugin that brings it, or correct the name.",
    ],
  ]);
});

test("RFC 49 rule 10: two plugins never share a column, but a field of the app can have the one of a plugin", () => {
  const flag = (name: string) => ({ id: "fld_one", name, type: "boolean", personal: false });
  const with1 = (key: string, name: string) => pluginWith(key, { "schema/note.json": addition("note", [flag(name)]) });
  const { collections: [note] = [] } = modelOf({ "schema/note.json": collection("note", []) }, [
    with1("my-key", "skip"),
    with1("my", "keySkip"),
  ]);
  assert.deepEqual(note?.fields.map(columnNames), [["my-key_skip"], ["my_key_skip"]]);

  const outcome = merge({ "schema/note.json": collection("note", [flag("csatSkip")]) }, [with1("csat", "skip")]);
  assert.deepEqual(outcome.ok ? [] : outcome.problems, [
    {
      code: "schema.duplicate_name",
      message: 'These fields would be stored under one name, "csat_skip": "csatSkip", "skip".',
      where: [
        { file: "schema/note.json", place: "fields[0].name" },
        { plugin: "@kite/csat", file: "schema/note.json", place: "fields[0].name" },
      ],
      fix: "rename one of them.",
    },
  ]);
});

test("S-021.7: a file that adds fields without `personal` gives one warning, which names the plugin", () => {
  const open = (id: string, name: string) => ({ id, name, type: "text" });
  const plugin = pluginWith("csat", {
    "schema/note.json": addition("note", [open("fld_b", "b"), open("fld_a", "a")]),
  });
  const { warnings } = merge({ "schema/note.json": collection("note", []) }, [plugin]);
  assert.deepEqual(
    warnings.map(({ code, where, message }) => [code, where, message]),
    [
      [
        "schema.personal_not_set",
        ["fields[0]", "fields[1]"].map((place) => ({ plugin: "@kite/csat", file: "schema/note.json", place })),
        '"b", "a" do not say whether they hold data about a person. Until they do, they are treated as if they did.',
      ],
    ],
  );
});

test("RFC 13 rule 75: a model with added fields comes back as it is", () => {
  const model = modelOf(exampleFiles, [csat, hyphen]);
  const outcome = checkModel(JSON.parse(JSON.stringify(model)), []);
  assert.deepEqual(outcome.ok ? outcome.model : outcome.problems, model);
});
