// What a record takes, in a model from a file (RFC 13 rules 74 and 75, RFC 40 rules 1 to 8).
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkModel, type Model } from "@unpublished/schema";
import { collection, modelOf, named, pluginWith } from "../merge/support/merge-files.ts";
import type { Loose } from "./support/small-model.ts";

const relation = (id: string, target: string) => ({ id, name: "thing", type: "relation", target });
const number = (id: string, name: string) => ({ id, name, type: "integer", required: true, min: 1 });
const loan = named(
  "rental.loan",
  [
    relation("fld_thing", "rental.bike"),
    number("fld_people", "people"),
    { id: "fld_size", name: "size", type: "string" },
  ],
  {
    ...{ id: "col_loan", plural: "loans" },
    takes: [
      { id: "tak_bike", thing: "thing", of: "seats", amount: "people" },
      { id: "tak_size", thing: "thing", value: "size" },
    ],
  },
);
const bike = named("rental.bike", [number("fld_seats", "seats")], { id: "col_bike", plural: "bikes" });
const rental = pluginWith("rental", { "schema/loan.json": loan, "schema/bike.json": bike });
const model = modelOf({ "schema/tent.json": collection("tent", [number("fld_seats", "seats")]) }, [rental]);
const takes = "collections[1].takes";

const problemsOf = (whole: unknown, further: unknown = []) => {
  const outcome = checkModel(whole, further);
  return outcome.ok ? [] : outcome.problems.map(({ code, where }) => [code, ...where.map(({ place }) => place)]);
};

test("RFC 13 rule 74: a model with entries comes back equal, also as further collections", () => {
  const outcome = checkModel(structuredClone(model), []);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  assert.deepEqual(outcome.model, model);
  const alone: Model = modelOf({});
  const further = checkModel(alone, modelOf({}, [rental]).collections);
  assert.ok(further.ok, JSON.stringify(further));
  assert.deepEqual(further.further, modelOf({}, [rental]).collections);
});

test("RFC 13 rule 75: what a file could not say is refused in a model too", () => {
  const invalid = "schema.invalid_value";
  const cases: [what: string, change: (takes: Loose, all: Loose[]) => void, code: string, place: string][] = [
    ["an empty list", (t) => t.splice(0), invalid, takes],
    ["no object", (t) => (t[0] = 1), invalid, `${takes}[0]`],
    ["an unknown key", (t) => (t[0].owner = "rental"), "schema.unknown_key", `${takes}[0].owner`],
    ["a name", (t) => (t[0].thing = { name: "thing" }), invalid, `${takes}[0].thing`],
    ["a field that is not there", (t) => (t[0].amount.id = "fld_x"), invalid, `${takes}[0].amount`],
    ["a field of the thing that is not there", (t) => (t[0].of.id = "fld_x"), invalid, `${takes}[0].of`],
    ["a field that does not fit", (t) => (t[1].value.id = "fld_people"), invalid, `${takes}[1].value`],
    ["another owner", (t) => (t[0].thing.owner = "app"), invalid, `${takes}[0].thing.owner`],
    ["another owner of the number", (t) => (t[0].of.owner = "app"), invalid, `${takes}[0].of.owner`],
    [
      "a thing of the app",
      (_, all) => (all[1].fields[0].target = { owner: "app", id: "col_tent" }),
      ...([invalid, `${takes}[0].thing`] as const),
    ],
  ];
  for (const [what, change, ...expected] of cases) {
    const changed: Loose = JSON.parse(JSON.stringify(model));
    change(changed.collections[1].takes, changed.collections);
    assert.deepEqual(problemsOf(changed)[0], expected, what);
  }
});

test("RFC 13 rule 75: an entry of a further collection whose thing is gone is refused, and stops nothing", () => {
  const [, lost] = JSON.parse(JSON.stringify(modelOf({}, [rental]).collections));
  assert.deepEqual(problemsOf(modelOf({}), [lost]), [["schema.invalid_value", "[0].takes[0].of"]]);
});
