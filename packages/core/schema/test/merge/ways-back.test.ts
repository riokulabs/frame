// What a relation is called from its other side, and when it needs a name of its own there.
import assert from "node:assert/strict";
import { test } from "node:test";
import { includableIn } from "@unpublished/schema";
import { addition, collection, type Files, modelOf, named, pluginWith, problemsOf } from "./support/merge-files.ts";

const text = (name: string) => ({ id: `fld_${name}`, name, type: "text", personal: false });
const to = (name: string, target: string, more: object = {}) => ({
  ...{ id: `fld_${name}`, name, type: "relation", target, personal: false, onDelete: "unlink" },
  ...more,
});
const line = (...fields: object[]): Files => ({ "schema/line.json": collection("line", fields) });
const repair = (...fields: object[]): Files => ({ "schema/repair.json": collection("repair", fields) });
const csat = (files: Files) => pluginWith("csat", files);

test("each relation has one name from the other side, and that of a plugin never takes one that the app can use", () => {
  const plugin = csat({
    "schema/survey.json": named("csat.survey", [
      to("about", "repair"),
      to("next", "csat.survey", { inverse: "before" }),
    ]),
    "schema/line.json": addition("line", [{ ...to("checked", "repair"), id: "fld_checked" }]),
  });
  const model = modelOf(
    {
      ...line(to("repair", "repair"), to("spare", "repair", { inverse: "spareFor" }), to("by", "core.member")),
      ...repair(to("parent", "repair", { inverse: "children" }), to("survey", "csat.survey")),
    },
    [plugin],
  );
  const backTo = (name: string) => {
    const found = [...model.collections, ...model.core].find((one) => one.name === name) ?? assert.fail(name);
    return includableIn(model, found).flatMap(({ name: way, part }) => ("from" in part ? [way] : []));
  };
  assert.deepEqual(backTo("repair").sort(), [
    "children",
    "csat.survey.about",
    "line.csat_checked",
    "lines",
    "spareFor",
  ]);
  assert.deepEqual(backTo("csat.survey").sort(), ["before", "repairs"]);
  assert.deepEqual(backTo("core.member"), ["line.by"]);
});

test("a name that would mean two things stops the check, and the message says where", () => {
  const needed = "schema.inverse_needed";
  const taken = "schema.duplicate_name";
  const [ofLine, ofRepair] = ["schema/line.json", "schema/repair.json"];
  const cases: [what: string, files: Files, ...problems: string[][]][] = [
    [
      "two to the same collection",
      { ...line(to("repair", "repair"), to("spare", "repair")), ...repair() },
      [needed, ofLine, "fields[0].name", ofLine, "fields[1].name"],
    ],
    ["one to its own", repair(to("parent", "repair")), [needed, ofRepair, "fields[0].name"]],
    [
      "a field has the plural",
      { ...line(to("repair", "repair")), ...repair(text("lines")) },
      [taken, ofLine, "plural", ofRepair, "fields[0].name"],
    ],
    [
      "another relation has it",
      { ...line(to("repair", "repair"), to("spare", "repair", { inverse: "lines" })), ...repair() },
      [taken, ofLine, "plural", ofLine, "fields[1].inverse"],
    ],
    [
      "a word that every answer has",
      { "schema/line.json": collection("line", [to("repair", "repair")], { plural: "restricted" }), ...repair() },
      ["schema.reserved_name", "schema/line.json", "plural"],
    ],
    [
      "one to a member",
      line(to("by", "core.member", { inverse: "lines" })),
      ["schema.invalid_value", ofLine, "fields[0].inverse"],
    ],
  ];
  for (const [what, files, ...problems] of cases) {
    assert.deepEqual(problemsOf(files), problems, what);
  }
  // A plugin that is added later cannot change what a name of the app means.
  const added = csat({ "schema/repair.json": addition("repair", [text("lines")]) });
  assert.deepEqual(problemsOf({ ...line(to("repair", "repair")), ...repair() }, [added]), []);
});
