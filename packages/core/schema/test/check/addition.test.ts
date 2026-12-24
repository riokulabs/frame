// A field that a plugin adds, in its file and in a model (RFC 49 rules 5 and 8).
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkModel } from "@unpublished/schema";
import { addition, collection, modelOf, pluginWith } from "../merge/support/merge-files.ts";
import { problemsIn } from "../support/schema-folders.ts";
import type { Loose } from "./support/small-model.ts";

const file = "schema/ticket.json";
const [invalid, required] = ["schema.invalid_addition", "schema.required_addition"];

test("S-021.5, RFC 49 rule 5: what no added field can be", async () => {
  const state = { initial: "a", states: [{ id: "st_a", name: "a", category: "new" }], transitions: [] };
  const cases: [settings: object, ...problem: string[]][] = [
    [{ type: "boolean", default: false, required: false }],
    [{ type: "string", unique: true }],
    [{ type: "boolean", required: true }, required, "fields[0].required"],
    [{ type: "state", ...state }, invalid, "fields[0].type"],
    [{ type: "number" }, invalid, "fields[0].type"],
    [{ type: "total" }, invalid, "fields[0].type"],
    [{ type: "string", unique: true, default: "a" }, invalid, "fields[0].default"],
    [{ type: "blob" }, "schema.invalid_value", "fields[0].type"],
  ];
  for (const [settings, code, place] of cases) {
    const text = JSON.stringify(addition("ticket", [{ id: "fld_a", name: "a", ...settings }]));
    assert.deepEqual(await problemsIn({ [file]: text }), code === undefined ? [] : [[code, [file, place]]], text);
  }
});

const model = modelOf(
  {
    "schema/plan.json": collection("plan", [], { scope: "global" }),
    [file]: collection("ticket", [{ id: "fld_a", name: "a", type: "integer" }], { indexes: [["a"]] }),
  },
  [
    pluginWith("csat", {
      [file]: addition(
        "ticket",
        [
          { id: "fld_a", name: "a", type: "integer" },
          { id: "fld_to", name: "to", type: "relation", target: "ticket", onDelete: "unlink" },
        ],
        { indexes: [["a"]] },
      ),
    }),
    pluginWith("nps", { [file]: addition("ticket", [{ id: "fld_b", name: "b", type: "string" }]) }),
  ],
);
const ticket = "collections[1]";

test("RFC 13 rule 75: a model is refused for an added field that no plugin could have added", () => {
  const state = {
    ...{ owner: "csat", id: "fld_s", name: "csat_s", type: "state", initial: { owner: "csat", id: "st_a" } },
    ...{ states: [{ id: "st_a", name: "a", category: "new", effects: [] }], transitions: [] },
  };
  const cases: [what: string, change: (ticket: Loose) => void, code: string, place: string][] = [
    ["required", (t) => (t.fields[1].required = true), required, "fields[1].required"],
    ["a state", (t) => t.fields.splice(2, 0, state), invalid, "fields[2].type"],
    [
      "unique with a default",
      (t) => Object.assign(t.fields[1], { unique: true, default: 1 }),
      ...([invalid, "fields[1].default"] as const),
    ],
    ["a relation that deletes", (t) => (t.fields[2].onDelete = "cascade"), invalid, "fields[2].onDelete"],
    ["the name of another key", (t) => (t.fields[1].name = "nps_a"), "schema.invalid_value", "fields[1].owner"],
    ["a name without a key", (t) => (t.fields[1].name = "c"), "schema.invalid_value", "fields[1].owner"],
    ["a wrong name behind the key", (t) => (t.fields[1].name = "csat_A"), "schema.invalid_value", "fields[1].name"],
    ["the core as its owner", (t) => (t.fields[3].owner = "core"), "schema.invalid_value", "fields[3].owner"],
    ["a field of the owner behind it", (t) => t.fields.push(t.fields.shift()), "schema.invalid_value", "fields[3]"],
    ["an index of the owner behind it", (t) => t.indexes.reverse(), "schema.invalid_value", "indexes[1]"],
    [
      "an index over two plugins",
      (t) => t.indexes[1].push({ field: { owner: "nps", id: "fld_b" } }),
      ...(["schema.invalid_value", "indexes[1]"] as const),
    ],
    ["the title", (t) => (t.title = { owner: "csat", id: "fld_a" }), "schema.invalid_value", "title"],
  ];
  assert.ok(checkModel(model, []).ok, JSON.stringify(checkModel(model, [])));
  for (const [what, change, code, place] of cases) {
    const changed = JSON.parse(JSON.stringify(model));
    change(changed.collections[1]);
    const outcome = checkModel(changed, []);
    assert.deepEqual(
      outcome.ok ? [] : outcome.problems.map((problem) => [problem.code, problem.where]),
      [[code, [{ place: `${ticket}.${place}` }]]],
      what,
    );
  }
});

test("RFC 13 rules 43 and 75: the key of a plugin that only adds fields is no name in the app of a model", () => {
  const changed = JSON.parse(JSON.stringify(model));
  changed.collections[0].plural = "nps";
  const outcome = checkModel(changed, []);
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, where]), [
    ["schema.duplicate_name", [{ place: "collections[0].plural" }]],
  ]);
});
