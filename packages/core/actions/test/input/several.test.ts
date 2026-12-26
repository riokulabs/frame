import assert from "node:assert/strict";
import { test } from "node:test";
import { inputChecker } from "../../src/input/input.ts";
import { app, collection, modelOf } from "../fixtures/helpdesk-model.ts";
import { counts, goodCatalog, trapped } from "../support/good-catalog.ts";

const links = { type: "relation", target: app("col_device"), global: false, onDelete: "restrict", many: true } as const;
const files = { type: "file", kinds: ["jpg"], maxSize: 5, sizes: [], public: false, required: false } as const;
/** `service.close` requires `owners`. */
const checkInput = inputChecker(
  goodCatalog(
    modelOf([
      collection("device", []),
      collection("service", [
        { ...app("fld_devices"), name: "devices", ...links },
        { ...app("fld_owners"), name: "owners", ...links },
        { ...app("fld_photos"), name: "photos", ...files, many: true },
        {
          ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open") },
          states: [
            { id: "st_open", name: "open", category: "active", effects: [] },
            { id: "st_done", name: "closed", category: "done", effects: [] },
          ],
          transitions: [{ action: "close", from: [app("st_open")], to: app("st_done"), require: [app("fld_owners")] }],
        },
      ]),
    ]),
  ),
);

const idOf = (index: number) => `0190a5b2-7c1e-7d3a-9f00-${index.toString(16).padStart(12, "0")}`;
const [a, b, c] = [idOf(1), idOf(2), idOf(3)];
const anId = "an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between.";
const listOrParts = 'Expected: a list of IDs, or an object with "add", "remove" or both.';

const update = (devices: unknown) => checkInput("service.update", { id: a, devices });
const refused = (name: string, message: string) => ({
  ...{ ok: false, code: "input.invalid", more: false },
  faults: [{ field: name, message }],
});

test("S-054.2 a list replaces everything, and add and remove change single links", () => {
  for (const devices of [
    [a, b],
    [],
    { add: [a] },
    { remove: [b] },
    { add: [a, b], remove: [c] },
    { add: [], remove: [] },
    { remove: [], add: [a] },
  ]) {
    assert.deepEqual(update(devices), { ok: true, values: { id: a, devices } }, JSON.stringify(devices));
  }
  assert.deepEqual(update({ add: [a], remove: undefined }), { ok: true, values: { id: a, devices: { add: [a] } } });
  assert.deepEqual(update(undefined), { ok: true, values: { id: a } });
});

test("S-054.2 a value that is wrong gives one fault, which says where the first wrong entry stands", () => {
  const cases: [devices: unknown, message: string][] = [
    [[a, "x", 5], `Expected: [1]: ${anId}`],
    [[a.toUpperCase()], `Expected: [0]: ${anId}`],
    [[[a]], `Expected: [0]: ${anId}`],
    [[null], `Expected: [0]: ${anId}`],
    [{ add: [a, null] }, `Expected: add[1]: ${anId}`],
    [{ add: [a], remove: [b, "x"] }, `Expected: remove[1]: ${anId}`],
    // Always "add" first, however the object was written.
    [{ remove: ["x"], add: ["x"] }, `Expected: add[0]: ${anId}`],
    [[a, b, a, "x"], "The ID at [2] stands twice."],
    [{ add: [a, a] }, "The ID at add[1] stands twice."],
    [{ remove: [b, a, b] }, "The ID at remove[2] stands twice."],
    [{ remove: [b, a], add: [a] }, "The ID at remove[1] stands twice."],
    [{ add: a }, "Expected: add: a list of IDs."],
    [{ add: [a], remove: null }, "Expected: remove: a list of IDs."],
    [{}, listOrParts],
    [{ add: undefined }, listOrParts],
    [{ add: [a], set: [b] }, listOrParts],
    [{ 0: a, length: 1 }, listOrParts],
    [new Set([a]), listOrParts],
    [a, listOrParts],
    ["", listOrParts],
    [null, "Expected: a value that is not null."],
  ];
  for (const [devices, message] of cases) {
    assert.deepEqual(update(devices), refused("devices", message), message);
  }
});

test("S-058.2 several files are given in the same two forms", () => {
  for (const photos of [[a, b], [], { add: [a], remove: [b] }]) {
    assert.deepEqual(checkInput("service.update", { id: a, photos }), { ok: true, values: { id: a, photos } });
  }
  assert.deepEqual(checkInput("service.update", { id: a, photos: a }), refused("photos", listOrParts));
});

test("S-054.2 a transition that requires links takes no empty list, and they may be left out", () => {
  const close = (owners: unknown) => checkInput("service.close", { id: a, owners });
  assert.deepEqual(close([]), refused("owners", "Expected: a list that is not empty."));
  // Whether that takes the last one is seen when it is saved (rule 74).
  for (const owners of [[b], { remove: [b] }, { add: [] }]) {
    assert.deepEqual(close(owners), { ok: true, values: { id: a, owners } });
  }
  assert.deepEqual(close(undefined), { ok: true, values: { id: a } });
});

test("S-054.2 a new record takes only a list", () => {
  const create = (devices: unknown) => checkInput("service.create", { devices });
  assert.deepEqual(create([b, c]), { ok: true, values: { devices: [b, c] } });
  assert.deepEqual(create([]), { ok: true, values: { devices: [] } });
  assert.deepEqual(create(undefined), { ok: true, values: {} });
  assert.deepEqual(create({ add: [b] }), refused("devices", "Expected: a list of IDs."));
  assert.deepEqual(create([b, "x"]), refused("devices", `Expected: [1]: ${anId}`));
});

test("S-054.2 no code of the caller runs, and a gap is no entry", () => {
  const gap = [a];
  gap[2] = c;
  const cases: [devices: unknown, message: string][] = [
    [gap, `Expected: [1]: ${anId}`],
    [new Array(2 ** 32 - 1), `Expected: [0]: ${anId}`],
    [trapped([a, b], 1), `Expected: [1]: ${anId}`],
    [{ add: trapped([a], 0) }, `Expected: add[0]: ${anId}`],
    [trapped({ remove: [a] }, "add"), listOrParts],
  ];
  for (const [devices, message] of cases) {
    assert.deepEqual(update(devices), refused("devices", message), message);
  }
  assert.equal(counts.reads, 0);
});

test("RFC 14 rule 44: a later change of the caller's lists changes nothing", () => {
  const list = [a];
  const parts = { add: [b], remove: [c] };
  const outcomes = [update(list), update(parts)];
  list.push(b);
  parts.add.push(a);
  parts.remove = [];
  assert.deepEqual(outcomes, [
    { ok: true, values: { id: a, devices: [a] } },
    { ok: true, values: { id: a, devices: { add: [b], remove: [c] } } },
  ]);
});

test("RFC 14 rule 74: 10,000 IDs pass without a version, and one more is refused before any is looked up", () => {
  const ids = Array.from({ length: 10_001 }, (_, index) => idOf(index));
  for (const given of [ids.slice(1), { add: ids.slice(1) }]) {
    assert.ok(update(given).ok);
  }
  assert.deepEqual(update(ids), refused("devices", "Expected: at most 10000 IDs."));
  assert.deepEqual(update({ remove: ids }), refused("devices", "Expected: remove: at most 10000 IDs."));
});
