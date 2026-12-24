// RFC 49 rules 5, 8 and 21: the fields that a disabled plugin left, as they stand in a file.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Collection, checkModel, type Model } from "@unpublished/schema";
import { addition, modelOf, pluginWith } from "../merge/support/merge-files.ts";
import { drafts, type Loose, model } from "./support/small-model.ts";

const note = { owner: "app", id: "col_note" };
const skip = {
  ...{ owner: "nps", id: "fld_skip", name: "nps_skip", type: "boolean" },
  ...{ required: false, default: false, personal: false },
};
const toTask = {
  ...{ owner: "nps", id: "fld_task", name: "nps_task", type: "relation", target: { owner: "app", id: "col_task" } },
  ...{ global: false, required: false, unique: false, onDelete: "unlink" },
};
const good = [
  { collection: note, field: skip },
  { collection: note, field: toTask },
];

test("RFC 49 rule 21: hidden fields come back equal and frozen, also in a further collection", () => {
  const inDrafts = { collection: { owner: "drafts", id: drafts[0]?.id }, field: skip };
  const outcome = checkModel(model, drafts, [...good, inDrafts]);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual(outcome.hiddenFields, [...good, inDrafts]);
  assert.ok(Object.isFrozen(outcome.hiddenFields) && Object.isFrozen(outcome.hiddenFields[0]?.field));
  const without = checkModel(model, []);
  assert.deepEqual(without.ok && without.hiddenFields, []);
});

test("RFC 13 rule 75: the target of a hidden field may be gone", () => {
  const field = { ...toTask, target: { owner: "app", id: "col_gone" } };
  assert.ok(checkModel(model, [], [{ collection: note, field }]).ok);
});

test("RFC 49 rule 30: hidden fields do not count among the 20 that plugins may add", () => {
  const fields = Array.from({ length: 20 }, (_, at) => ({ id: `fld_n${at}`, name: `n${at}`, type: "boolean" }));
  const full = modelOf({ "schema/note.json": { ...noteFile, fields: [] } }, [
    pluginWith(
      "csat",
      { "schema/note.json": addition("note", fields) },
      { extends: { note: fields.map(({ name }) => name) } },
    ),
  ]);
  assert.ok(checkModel(full, [], [{ collection: note, field: skip }]).ok);
});
const noteFile = { format: 1, id: "col_note", name: "note", plural: "notes", scope: "workspace" };

const invalid = "schema.invalid_value";
const refused: [what: string, change: (hidden: Loose) => unknown, code: string, place: string | undefined][] = [
  ["a list that is none", () => ({}), invalid, undefined],
  ["an entry that is none", () => [null], invalid, "hiddenFields[0]"],
  ["a key too many", (h) => [{ ...h[0], since: 1 }], invalid, "hiddenFields[0]"],
  ["no reference", (h) => [{ ...h[0], collection: "note" }], invalid, "hiddenFields[0].collection"],
  [
    "a collection that is not there",
    (h) => [h[0], { ...h[1], collection: { owner: "app", id: "col_x" } }],
    ...(["schema.unknown_collection", "hiddenFields[1].collection"] as const),
  ],
  ["a field of the owner", (h) => withField(h, { owner: "app", name: "skip" }), invalid, "hiddenFields[0].field.owner"],
  ["no owner", (h) => withField(h, { owner: 1 }), invalid, "hiddenFields[0].field.owner"],
  ["a name of another plugin", (h) => withField(h, { owner: "csat" }), invalid, "hiddenFields[0].field.owner"],
  ["a wrong name", (h) => withField(h, { name: 'nps_a"b' }), invalid, "hiddenFields[0].field.name"],
  [
    "a required one",
    (h) => withField(h, { required: true }),
    "schema.required_addition",
    "hiddenFields[0].field.required",
  ],
  [
    "a number",
    ([{ collection }]) => [{ collection, field: number }],
    "schema.invalid_addition",
    "hiddenFields[0].field.type",
  ],
  [
    "a unique one with a default",
    (h) => withField(h, { type: "integer", unique: true, default: 1 }),
    ...(["schema.invalid_addition", "hiddenFields[0].field.default"] as const),
  ],
  [
    "a relation on cascade",
    ([, h]) => [{ ...h, field: { ...h.field, onDelete: "cascade" } }],
    ...(["schema.invalid_addition", "hiddenFields[0].field.onDelete"] as const),
  ],
];
const { required: _, default: __, ...plain } = skip;
const number = { ...plain, type: "number", unique: true };
const withField = ([first]: Loose, change: object) => [{ ...first, field: { ...first.field, ...change } }];
for (const [what, change, code, place] of refused) {
  test(`RFC 49 rule 5: hidden fields are refused for ${what}`, () => {
    const outcome = checkModel(model as Model, [] as Collection[], change(structuredClone(good)));
    assert.deepEqual(
      !outcome.ok && outcome.problems.map((one) => [one.code, one.where[0]?.place])[0],
      [code, place],
      JSON.stringify(outcome),
    );
  });
}
