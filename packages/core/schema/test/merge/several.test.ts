// Fields for files, and relations to several records (RFC 13 rules 64, 77 and 86 to 88).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "@unpublished/contracts";
import { type Model, mergeSchema } from "@unpublished/schema";
import { versionOf } from "../../src/version.ts";
import { collection } from "./support/merge-files.ts";

/** Reading refuses such fields until they can be stored, so these files come without a check. */
const mergeUnread = (...files: object[]) =>
  mergeSchema(
    versionOf(
      files.map((content, index) => ({ file: `schema/${index}.json`, content: content as Record<string, Json> })),
    ),
    [],
  );
function modelOf(...files: object[]): Model {
  const outcome = mergeUnread(...files);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.model;
}
function problemsOf(...files: object[]) {
  const outcome = mergeUnread(...files);
  return outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where.map(({ place }) => place)]);
}

const own = { owner: "app", personal: false };
const photos = { id: "fld_photos", name: "photos", type: "file", personal: false, kinds: ["png", "jpg"] };
const devices = { id: "fld_devices", name: "devices", type: "relation", personal: false, target: "device", many: true };
const device = collection("device", []);
const fieldIn = (model: Model, name: string) => model.collections.find((one) => one.name === name)?.fields[0];

test("RFC 13 rule 64: a field for files stands in the model with its defaults", () => {
  const short = modelOf(collection("note", [photos]));
  const defaults = { required: false, many: false, maxSize: 100, sizes: [], public: false };
  assert.deepEqual(fieldIn(short, "note"), { ...own, ...photos, ...defaults });
  assert.deepEqual(modelOf(collection("note", [{ ...photos, ...defaults }])), short);

  // With `many`, no field for files is required (S-058.1).
  const rest = { maxSize: 5, sizes: [{ name: "s", width: 2, height: 1 }], public: true };
  for (const settings of [
    { ...rest, required: false, many: true },
    { ...rest, required: true, many: false },
  ]) {
    const field = { ...photos, ...settings };
    assert.deepEqual(fieldIn(modelOf(collection("note", [field])), "note"), { ...own, ...field });
  }
});

test("RFC 13 rule 64: a relation to several records has `many`, and neither `required` nor `unique`", () => {
  const short = modelOf(collection("note", [devices]), device);
  const target = { owner: "app", id: "col_device" };
  assert.deepEqual(fieldIn(short, "note"), { ...own, ...devices, target, global: false, onDelete: "restrict" });
  const written = { ...devices, required: false, unique: false, onDelete: "restrict" };
  assert.deepEqual(modelOf(collection("note", [written]), device), short);

  const plan = { ...device, scope: "global" };
  assert.deepEqual(fieldIn(modelOf(collection("note", [devices]), plan), "note"), {
    ...own,
    ...devices,
    target,
    global: true,
  });
  assert.notEqual(modelOf(collection("note", [{ ...devices, many: false }]), device).hash, short.hash);
});

test("RFC 13 rule 88: a collection lists a relation to several records like any other", () => {
  const model = modelOf(collection("note", [devices]), device);
  assert.deepEqual(model.collections.find(({ name }) => name === "device")?.pointedAtBy, [
    { collection: { owner: "app", id: "col_note" }, field: { owner: "app", id: "fld_devices" } },
  ]);
});

test("RFC 13 rule 86: neither can be a title or stand in an index, but a transition may require both", () => {
  const status = {
    ...{ id: "fld_status", name: "status", type: "state", personal: false, initial: "x" },
    states: [{ id: "st_x", name: "x", category: "new" }],
    transitions: [{ action: "go", from: ["x"], to: "x", require: ["photos", "devices"] }],
  };
  const fields = [photos, devices, status];
  assert.deepEqual(problemsOf(collection("note", fields), device), []);
  for (const name of ["photos", "devices"]) {
    assert.deepEqual(problemsOf(collection("note", fields, { title: name, indexes: [["id"], ["id", name]] }), device), [
      ["schema.invalid_value", "title"],
      ["schema.invalid_value", "indexes[1][1]"],
    ]);
  }
  const toOne = { ...devices, many: false };
  assert.deepEqual(problemsOf(collection("note", [toOne], { title: "devices", indexes: [["devices"]] }), device), []);
});

test("RFC 13 rule 87: both count as a field, weigh nothing and have no column", () => {
  const several = (count: number, field: object, prefix = "f") =>
    Array.from({ length: count }, (_, index) => ({ ...field, id: `fld_${prefix}${index}`, name: `${prefix}${index}` }));
  // 31 * 2,050 = 63,550. With 24 each, 219 more would weigh another 5,256, which is too much.
  const strings = several(31, { type: "string", personal: false }, "s");
  for (const field of [photos, devices]) {
    assert.deepEqual(problemsOf(collection("note", several(250, field)), device), [], field.name);
    assert.deepEqual(problemsOf(collection("note", several(251, field)), device), [
      ["schema.collection_too_large", undefined],
    ]);
    assert.deepEqual(problemsOf(collection("note", [...strings, ...several(219, field)]), device), [], field.name);
    // Its name is stored nowhere as a column, so it can be long, and be like that of a column.
    const long = { ...field, name: `a${"B".repeat(39)}` };
    assert.deepEqual(problemsOf(collection("note", [long]), device), [], field.name);
    const beside = { id: "fld_z", name: "dueBy_id", type: "text", personal: false };
    assert.deepEqual(problemsOf(collection("note", [{ ...field, name: "dueBy" }, beside]), device), [], field.name);
  }
});

test("RFC 13 rule 41: two of them with one name are one problem", () => {
  assert.deepEqual(problemsOf(collection("note", [photos, { ...devices, name: "photos" }]), device), [
    ["schema.duplicate_name", "fields[0].name", "fields[1].name"],
  ]);
});
