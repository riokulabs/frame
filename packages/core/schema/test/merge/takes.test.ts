// What a record takes, between the files and in the model (RFC 40 rules 1 to 8).
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTaken } from "../../src/merge/takes.ts";
import { exampleFiles, exampleModel } from "./fixtures/example-app.ts";
import { collection, type Files, modelOf, named, pluginWith, problemsOf } from "./support/merge-files.ts";

const invalid = "schema.invalid_value";
const file = "schema/booking.json";
const relation = (name: string, target: string, rest: object = {}) => ({
  ...{ id: `fld_${name}`, name, type: "relation", target },
  ...rest,
});
const field = (name: string, type: string, rest: object = { required: true }) => ({
  ...{ id: `fld_${name}`, name, type },
  ...rest,
});
const tent = collection("tent", [field("seats", "integer"), field("spare", "integer", {}), field("weight", "float")]);
const entry = { id: "tak_tent", thing: "tent" };

/** A booking that takes this, beside a tent. */
const booking = (take: object, rest: Files = {}): Files => ({
  [file]: collection(
    "booking",
    [
      relation("tent", "tent"),
      relation("guide", "core.member"),
      relation("plan", "plan"),
      field("stay", "period"),
      field("maybe", "period", {}),
      field("people", "integer", { required: true, min: 1 }),
      field("none", "integer", { required: true, min: 0 }),
      field("any", "integer"),
      field("few", "integer", { min: 1 }),
      field("size", "string", {}),
      field("color", "enum", { options: ["red"] }),
      field("note", "text", {}),
    ],
    { takes: [{ ...entry, ...take }] },
  ),
  "schema/tent.json": tent,
  "schema/plan.json": collection("plan", [], { scope: "global" }),
  ...rest,
});
const ref = (id: string, owner = "app") => ({ owner, id });
const takesOf = (files: Files, name: string, plugins?: Parameters<typeof modelOf>[1]) =>
  modelOf(files, plugins).collections.find((one) => one.name === name)?.takes;

test("RFC 40 rules 2 to 6: the model names each field by its owner and ID", () => {
  const thing = { id: "tak_tent", thing: ref("fld_tent") };
  const cases: [take: object, expected: object][] = [
    [{}, {}],
    [{ during: "stay" }, { during: ref("fld_stay") }],
    [
      { during: "stay", after: 90, value: "size" },
      { during: ref("fld_stay"), after: 90, value: ref("fld_size") },
    ],
    [{ value: "color" }, { value: ref("fld_color") }],
    [{ of: "seats" }, { of: ref("fld_seats") }],
    [
      { of: "seats", amount: "people" },
      { of: ref("fld_seats"), amount: ref("fld_people") },
    ],
  ];
  for (const [take, expected] of cases) {
    assert.deepEqual(takesOf(booking(take), "booking"), [{ ...thing, ...expected }], JSON.stringify(take));
  }
});

test("RFC 40 rules 2 and 4 to 7: refuses each field that is not there or does not fit, at its key", () => {
  const cases: [what: string, take: object, key: string][] = [
    ["a thing that is not there", { thing: "ghost" }, "thing"],
    ["a thing that is no relation", { thing: "size" }, "thing"],
    ["a member", { thing: "guide" }, "thing"],
    ["a global thing", { thing: "plan" }, "thing"],
    ["during, not there", { during: "ghost" }, "during"],
    ["during, of the thing", { during: "seats" }, "during"],
    ["during, no period", { during: "size" }, "during"],
    ["during, not required", { during: "maybe" }, "during"],
    ["of, not there", { of: "ghost" }, "of"],
    ["of, in this collection", { of: "people" }, "of"],
    ["of, no integer", { of: "weight" }, "of"],
    ["of, not required", { of: "spare" }, "of"],
    ["amount, not there", { of: "seats", amount: "ghost" }, "amount"],
    ["amount, of the thing", { of: "seats", amount: "seats" }, "amount"],
    ["amount, no integer", { of: "seats", amount: "size" }, "amount"],
    ["amount, not required", { of: "seats", amount: "few" }, "amount"],
    ["amount, from 0", { of: "seats", amount: "none" }, "amount"],
    ["amount, without min", { of: "seats", amount: "any" }, "amount"],
    ["value, not there", { value: "ghost" }, "value"],
    ["value, neither string nor enum", { value: "note" }, "value"],
  ];
  for (const [what, take, key] of cases) {
    assert.deepEqual(problemsOf(booking(take)), [[invalid, file, `takes[0].${key}`]], what);
  }
});

test("RFC 40 rules 2 and 5: what is wrong with the thing is said once", () => {
  assert.deepEqual(problemsOf(booking({ thing: "guide", of: "ghost" })), [[invalid, file, "takes[0].thing"]]);
  const lost = {
    [file]: collection("booking", [relation("tent", "ghost")], { takes: [{ ...entry, of: "seats" }] }),
  };
  assert.deepEqual(problemsOf(lost), [["schema.unknown_collection", file, "fields[0].target"]]);
});

test("RFC 40 rule 2: a relation to many records is no thing", () => {
  // No file can have such a relation yet, so the check gets it directly.
  const content = collection("booking", [relation("tent", "tent", { many: true })], { takes: [entry] });
  const target = { ref: ref("col_tent"), scope: "workspace" } as const;
  const found = checkTaken([{ owner: "app", path: file, content } as never], new Map([["tent", target]]));
  assert.deepEqual(
    found.map(({ code, where: [{ place }] }) => [code, place]),
    [[invalid, ["takes", 0, "thing"]]],
  );
});

test("RFC 40 rule 7: one run names every wrong entry once, at its own key", () => {
  const wrong = [
    { thing: "ghost" },
    { thing: "tent", during: "maybe" },
    { thing: "tent", of: "spare" },
    { thing: "tent", of: "seats", amount: "none" },
    { thing: "tent", value: "note" },
  ].map((take, at) => ({ id: `tak_${at}`, ...take }));
  const all = booking({});
  const files = { ...all, [file]: { ...all[file], takes: wrong } };
  assert.deepEqual(
    problemsOf(files),
    ["thing", "during", "of", "amount", "value"].map((key, at) => [invalid, file, `takes[${at}].${key}`]),
  );
});

/** A plugin that rents out what `target` names, beside a bike of its own and with every right to point elsewhere. */
const rental = (target: string, take: object = {}) =>
  pluginWith(
    "rental",
    {
      "schema/loan.json": named("rental.loan", [relation("thing", target)], {
        ...{ id: "col_loan", plural: "loans", takes: [{ id: "tak_loan", thing: "thing", ...take }] },
      }),
      "schema/bike.json": named("rental.bike", [field("count", "integer")], { id: "col_bike", plural: "bikes" }),
    },
    { mayHold: ["tent", "shop.van"] },
  );
const shop = pluginWith("shop", {
  "schema/van.json": named("shop.van", [field("seats", "integer")], { id: "col_van", plural: "vans" }),
});
const files = { "schema/tent.json": tent };

test("RFC 40 rule 3: a plugin gives out what is its own", () => {
  assert.deepEqual(takesOf(files, "rental.loan", [rental("rental.bike", { of: "count" }), shop]), [
    { id: "tak_loan", thing: ref("fld_thing", "rental"), of: ref("fld_count", "rental") },
  ]);
});

test("RFC 40 rule 3: a plugin never takes a thing of the app or of another plugin, although it may point to it", () => {
  for (const target of ["tent", "shop.van"]) {
    for (const take of [{}, { of: "seats" }]) {
      assert.deepEqual(problemsOf(files, [rental(target, take), shop]), [
        [invalid, "@kite/rental", "schema/loan.json", "takes[0].thing"],
      ]);
    }
  }
  // Only the entry is wrong: without it, the same relations are let through.
  for (const target of ["tent", "shop.van"]) {
    const loan = named("rental.loan", [relation("thing", target)], { id: "col_loan", plural: "loans" });
    const plain = pluginWith("rental", { "schema/loan.json": loan }, { mayHold: ["tent", "shop.van"] });
    assert.deepEqual(problemsOf(files, [plain, shop]), []);
  }
});

test("RFC 40 rule 3: the app may take a thing of a plugin", () => {
  const trip = collection("trip", [relation("van", "shop.van")], {
    takes: [{ id: "tak_van", thing: "van", of: "seats" }],
  });
  assert.deepEqual(takesOf({ "schema/trip.json": trip }, "trip", [shop]), [
    { id: "tak_van", thing: ref("fld_van"), of: ref("fld_seats", "shop") },
  ]);
});

test("RFC 40 rule 1: one owner uses each ID of an entry once, in all its files", () => {
  const takes = [entry];
  const other = { ...collection("visit", [{ ...relation("tent", "tent"), id: "fld_v" }], { takes }) };
  assert.deepEqual(problemsOf(booking({}, { "schema/visit.json": other })), [
    ["schema.duplicate_id", file, "takes[0].id", "schema/visit.json", "takes[0].id"],
  ]);
  const twice = collection("booking", [relation("tent", "tent")], { takes: [entry, entry] });
  assert.deepEqual(problemsOf({ ...files, [file]: twice }), [
    ["schema.duplicate_id", file, "takes[0].id", file, "takes[1].id"],
  ]);
  // Another owner may have the same.
  assert.deepEqual(problemsOf(booking({}), [rental("rental.bike", { id: "tak_tent" }), shop]), []);
});

test("RFC 40 rule 8: a model without entries is the same as before, and an entry changes the hash", () => {
  // Its hash is written out there, from before there were entries.
  assert.deepEqual(modelOf(exampleFiles), exampleModel);
  assert.ok(exampleModel.collections.every((one) => !Object.hasOwn(one, "takes")));
  const hashes = [
    {},
    { during: "stay" },
    { during: "stay", after: 1 },
    { during: "stay", after: 2 },
    { value: "size" },
  ];
  assert.equal(new Set(hashes.map((take) => modelOf(booking(take)).hash)).size, 5);
});
