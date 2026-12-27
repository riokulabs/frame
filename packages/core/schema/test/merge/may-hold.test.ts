// A plugin keeps the records of others from being deleted only if the app says so (RFC 13 rule 90).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginSchema } from "@unpublished/schema";
import {
  collection,
  type Files,
  merge,
  modelOf,
  named,
  orders,
  pluginWith,
  problemsOf,
} from "./support/merge-files.ts";

const file = "schema/survey.json";
const app: Files = {
  "schema/ticket.json": collection("ticket", []),
  "schema/invoice.json": collection("invoice", []),
  "schema/country.json": collection("country", [], { scope: "global", plural: "countries" }),
};
const to = (target: string, more: object = {}) => ({
  ...{ id: "fld_to", name: "to", type: "relation", target, personal: false },
  ...more,
});
const csat = (relation: object, more: Partial<PluginSchema> = {}) =>
  pluginWith("csat", { [file]: named("csat.survey", [relation]) }, more);
const other = pluginWith("other", { "schema/note.json": named("other.note") });
const needsYes = [["schema.needs_yes", "@kite/csat", file, "fields[0].onDelete"]];

test("S-021.5 a plugin holds back the records of others only with a yes of the app for this collection", () => {
  const restrict = { onDelete: "restrict" };
  const cases: [what: string, relation: object, mayHold: string[] | undefined, isRefused: boolean][] = [
    ["restrict", to("ticket", restrict), undefined, true],
    ["without onDelete, which means the same", to("ticket"), undefined, true],
    ["an empty list", to("ticket"), [], true],
    ["restrict, with the yes", to("ticket", restrict), ["ticket"], false],
    ["without onDelete, with the yes", to("ticket"), ["invoice", "ticket"], false],
    ["a yes for another collection", to("invoice"), ["ticket"], true],
    ["a yes for a ticket, and a member", to("core.member"), ["ticket"], true],
    ["a member, with the yes", to("core.member"), ["core.member"], false],
    ["another plugin", to("other.note"), ["ticket"], true],
    ["another plugin, with the yes", to("other.note"), ["other.note"], false],
    ["cascade", to("ticket", { onDelete: "cascade" }), undefined, false],
    ["unlink", to("ticket", { onDelete: "unlink" }), undefined, false],
    ["its own collection", to("csat.survey", { inverse: "from" }), undefined, false],
    // Deleting a global record never asks who points to it, so nothing is held back.
    ["a global collection", to("country"), undefined, false],
  ];
  for (const [what, relation, mayHold, isRefused] of cases) {
    const plugins = [csat(relation, mayHold && { mayHold }), other];
    assert.deepEqual(problemsOf(app, plugins), isRefused ? needsYes : [], what);
  }
});

test("S-021.5 the app itself needs no yes, and the yes for one plugin is none for another", () => {
  const own = {
    ...app,
    "schema/task.json": collection("task", [to("ticket"), to("csat.survey", { id: "fld_b", name: "b" })]),
  };
  assert.deepEqual(problemsOf(own, [csat(to("ticket"), { mayHold: ["ticket"] })]), []);
  const second = pluginWith("other", {}, { mayHold: ["ticket"] });
  assert.deepEqual(problemsOf(app, [csat(to("ticket")), second]), needsYes);
  const alike = { ...app, "schema/tick.json": collection("tick", []) };
  assert.deepEqual(problemsOf(alike, [csat(to("ticket"), { mayHold: ["tick"] })]), needsYes);
});

test("S-021.5 the yes changes nothing in the model", () => {
  const relation = to("ticket", { onDelete: "cascade" });
  assert.deepEqual(modelOf(app, [csat(relation, { mayHold: ["ticket"] })]), modelOf(app, [csat(relation)]));
});

test("RFC 13 rule 90: the report says what the plugin would hold back, and how to allow it", () => {
  const problemOf = (relation: object) => {
    const outcome = merge(app, [csat(relation)]);
    return outcome.ok ? [] : outcome.problems;
  };
  const place = { plugin: "@kite/csat", file, place: "fields[0].onDelete" };
  const [optional] = problemOf(to("ticket"));
  assert.deepEqual(optional, {
    code: "schema.needs_yes",
    message:
      '"to" of "csat.survey" would keep each record of "ticket" that it points to from being deleted, and the app does not let @kite/csat do that.',
    where: [place],
    fix: 'if you want this, add "ticket" to mayHold["@kite/csat"] in app.config.json. Otherwise tell the author of the plugin to write "cascade" or "unlink".',
  });
  // A required relation cannot be emptied, so "unlink" would be refused next.
  const [required] = problemOf(to("ticket", { required: true }));
  assert.match(required?.fix ?? "", / Otherwise tell the author of the plugin to write "cascade"\.$/u);
});

test("RFC 13 rule 90: a name in `mayHold` that is no collection stands there, before the files", () => {
  const plugins = [
    pluginWith("b", { [file]: named("wrong") }, { mayHold: ["core.member", "tickets"] }),
    pluginWith("a", {}, { name: "id", mayHold: ["ticket", "nothing", "a.note"] }),
    pluginWith("c", {}, { mayHold: [] }),
  ];
  const config = "app.config.json";
  for (const order of orders(plugins)) {
    assert.deepEqual(problemsOf(app, order), [
      ["schema.unknown_collection", config, 'mayHold["@kite/b"][1]'],
      ["schema.unknown_collection", config, 'mayHold["id"][1]'],
      ["schema.unknown_collection", config, 'mayHold["id"][2]'],
      ["schema.wrong_owner", "@kite/b", file, "name"],
    ]);
  }
  const outcome = merge(app, [pluginWith("a", {}, { mayHold: ["tickets"] })]);
  assert.deepEqual(outcome.ok ? [] : outcome.problems, [
    {
      code: "schema.unknown_collection",
      message:
        'The app lets @kite/a hold back "tickets", and no collection has this name. These are the collections: "core.member", "country", "invoice", "ticket".',
      where: [{ file: config, place: 'mayHold["@kite/a"][0]' }],
      fix: "write one of these, or take it out.",
    },
  ]);
});
