// A plugin could also hold a record of somebody else through one that is deleted with it (RFC 13 rule 90).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginSchema } from "@unpublished/schema";
import { collection, type Files, merge, named, orders, pluginWith, problemsOf } from "./support/merge-files.ts";

const app: Files = {
  "schema/ticket.json": collection("ticket", []),
  "schema/invoice.json": collection("invoice", []),
};
const relation = (name: string, target: string, onDelete?: string) => ({
  ...{ id: `fld_${name}`, name, type: "relation", target, personal: false },
  ...(onDelete === undefined ? {} : { onDelete }),
});
/** Its records are deleted with those of `targets`. */
const along = (name: string, ...targets: string[]) =>
  named(
    name,
    targets.map((target, index) => ({
      ...relation(`to${index}`, target, "cascade"),
      id: `fld_${name.replace(".", "_")}_${index}`,
    })),
    { id: `col_${name.replace(".", "_")}`, plural: `${name.replace(".", "_")}s` },
  );
const hold = (key: string, onDelete?: string) =>
  named(`${key}.hold`, [relation("held", "csat.survey", onDelete)], { id: `col_${key}_hold`, plural: `${key}_holds` });
const holdFile = "schema/hold.json";
const csat = (files: Files, mayHold?: string[]) => pluginWith("csat", files, mayHold && { mayHold });
const atHold = (key = "csat") => ["schema.needs_yes", `@kite/${key}`, holdFile, "fields[0].onDelete"];
const textsOf = (plugins: readonly PluginSchema[]) => {
  const outcome = merge(app, plugins);
  return outcome.ok ? [] : outcome.problems.map(({ message, fix }) => [message, fix]);
};

test("RFC 13 rule 90: what goes along with a ticket holds the ticket too, so it needs the yes", () => {
  const survey = (...targets: string[]) => ({ "schema/survey.json": along("csat.survey", ...targets) });
  const visit = (...targets: string[]) => ({ "schema/visit.json": along("csat.visit", ...targets) });
  const holds = { [holdFile]: hold("csat", "restrict") };
  const cases: [what: string, files: Files, mayHold: string[] | undefined, problems: number][] = [
    ["a survey with its ticket", { ...holds, ...survey("ticket") }, undefined, 1],
    ["without onDelete, which means the same", { [holdFile]: hold("csat"), ...survey("ticket") }, undefined, 1],
    ["with the yes", { ...holds, ...survey("ticket") }, ["ticket"], 0],
    ["a yes for another collection", { ...holds, ...survey("ticket") }, ["invoice"], 1],
    ["a member", { ...holds, ...survey("core.member") }, ["ticket"], 1],
    ["over three collections", { ...holds, ...survey("csat.visit"), ...visit("ticket") }, undefined, 1],
    ["over three collections, with the yes", { ...holds, ...survey("csat.visit"), ...visit("ticket") }, ["ticket"], 0],
    ["in a circle", { ...holds, ...survey("csat.visit"), ...visit("csat.survey", "ticket") }, undefined, 1],
    [
      "in a circle, with the yes",
      { ...holds, ...survey("csat.visit"), ...visit("csat.survey", "ticket") },
      ["ticket"],
      0,
    ],
    ["a circle of its own", { ...holds, ...survey("csat.visit"), ...visit("csat.survey") }, undefined, 0],
    ["with two of the app", { ...holds, ...survey("ticket", "invoice") }, undefined, 2],
    ["with one ticket by two relations", { ...holds, ...survey("ticket", "ticket") }, undefined, 1],
    ["with two of the app, and one yes", { ...holds, ...survey("ticket", "invoice") }, ["invoice"], 1],
    ["a hold that is deleted too", { [holdFile]: hold("csat", "cascade"), ...survey("ticket") }, undefined, 0],
    ["a hold that is emptied", { [holdFile]: hold("csat", "unlink"), ...survey("ticket") }, undefined, 0],
  ];
  for (const [what, files, mayHold, problems] of cases) {
    assert.deepEqual(problemsOf(app, [csat(files, mayHold)]), Array(problems).fill(atHold()), what);
  }
  // `unlink` goes along with nothing.
  const emptied = named("csat.survey", [relation("about", "ticket", "unlink")]);
  assert.deepEqual(problemsOf(app, [csat({ ...holds, "schema/survey.json": emptied })]), []);
});

test("RFC 13 rule 90: the yes is that of the plugin with the hold", () => {
  const survey = { "schema/survey.json": along("csat.survey", "ticket") };
  const both = (ofCsat: string[], ofOther: string[]) => [
    csat(survey, ofCsat),
    pluginWith("other", { [holdFile]: hold("other") }, { mayHold: ofOther }),
  ];
  assert.deepEqual(problemsOf(app, both([], ["csat.survey", "ticket"])), []);
  assert.deepEqual(problemsOf(app, both(["ticket"], ["csat.survey"])), [atHold("other")]);
  // The survey is of another plugin, so holding it needs a yes as well.
  assert.deepEqual(problemsOf(app, both(["ticket"], [])), [atHold("other"), atHold("other")]);
});

test("RFC 13 rule 90: a plugin needs no yes for what goes along with its own records", () => {
  const survey = { "schema/survey.json": along("csat.survey", "other.note") };
  const other = (mayHold: string[]) =>
    pluginWith("other", { [holdFile]: hold("other"), "schema/note.json": along("other.note") }, { mayHold });
  assert.deepEqual(problemsOf(app, [csat(survey), other(["csat.survey"])]), []);
});

test("RFC 13 rule 90: the app needs no yes, and the way may lead through its collections", () => {
  const survey = { "schema/survey.json": along("csat.survey", "comment") };
  const comment = { "schema/comment.json": along("comment", "ticket") };
  const own = { ...app, ...comment, "schema/task.json": collection("task", [relation("held", "csat.survey")]) };
  assert.deepEqual(problemsOf(own, [csat(survey)]), []);
  const holding = { ...survey, [holdFile]: hold("csat") };
  assert.deepEqual(problemsOf(own, [csat(holding)]), [atHold(), atHold()]);
  assert.deepEqual(problemsOf(own, [csat(holding, ["comment"])]), [atHold()]);
  assert.deepEqual(problemsOf(own, [csat(holding, ["comment", "ticket"])]), []);
});

test("RFC 13 rule 90: the yes for a collection is enough for what its own owner deletes with it", () => {
  // The app itself says what its comments go along with, also if that is a member.
  const comment = { ...app, "schema/comment.json": along("comment", "ticket", "core.member") };
  const ofApp = named("csat.hold", [relation("held", "comment")]);
  assert.deepEqual(problemsOf(comment, [csat({ [holdFile]: ofApp }, ["comment"])]), []);
  const both = { "schema/survey.json": along("csat.survey", "csat.visit"), "schema/visit.json": along("csat.visit") };
  const other = pluginWith("other", { [holdFile]: hold("other") }, { mayHold: ["csat.survey"] });
  assert.deepEqual(problemsOf(app, [csat(both), other]), []);
});

test("RFC 13 rule 90: a collection that is not there gives only its own problem", () => {
  const files = { "schema/survey.json": along("csat.survey", "tickets"), [holdFile]: hold("csat") };
  assert.deepEqual(problemsOf(app, [csat(files)]), [
    ["schema.unknown_collection", "@kite/csat", "schema/survey.json", "fields[0].target"],
  ]);
});

test("RFC 13 rule 90: a locked state holds what its record goes along with", () => {
  const state = {
    ...{ id: "fld_status", name: "status", type: "state", personal: false, initial: "open" },
    states: [
      { id: "st_open", name: "open", category: "new" },
      { id: "st_done", name: "done", category: "done", effects: ["archived", "locked"] },
    ],
    transitions: [{ action: "finish", from: ["open"], to: "done" }],
  };
  const survey = (onDelete: string) => ({
    "schema/survey.json": named("csat.survey", [relation("about", "ticket", onDelete), state]),
  });
  const place = ["schema.needs_yes", "@kite/csat", "schema/survey.json", "fields[1].states[1].effects[1]"];
  assert.deepEqual(problemsOf(app, [csat(survey("cascade"))]), [place]);
  assert.deepEqual(problemsOf(app, [csat(survey("cascade"), ["ticket"])]), []);
  assert.deepEqual(problemsOf(app, [csat(survey("unlink"))]), []);
  // The app may lock what it likes.
  const note = collection("note", [relation("about", "ticket", "cascade"), state]);
  assert.deepEqual(problemsOf({ ...app, "schema/note.json": note }), []);
  assert.deepEqual(textsOf([csat(survey("cascade"))]), [
    [
      'A record of "csat.survey" in the state "done" is locked, so it cannot be deleted. That record is deleted together with its record of "ticket", so it would hold that one too, and the app does not let @kite/csat do that. This is the way: "csat.survey", "ticket".',
      'if you want this, add "ticket" to mayHold["@kite/csat"] in app.config.json. Otherwise tell the author of the plugin to take "locked" out.',
    ],
  ]);
});

test("RFC 13 rule 90: the report names what would be held, and the shortest way to it", () => {
  const files = {
    [holdFile]: hold("csat"),
    "schema/survey.json": along("csat.survey", "csat.visit", "csat.stay"),
    "schema/visit.json": along("csat.visit", "csat.stay"),
    "schema/stay.json": along("csat.stay", "ticket"),
  };
  for (const plugins of orders([csat(files), pluginWith("other", {})])) {
    assert.deepEqual(textsOf(plugins), [
      [
        '"held" of "csat.hold" would keep each record of "csat.survey" that it points to from being deleted. That record is deleted together with its record of "ticket", so it would hold that one too, and the app does not let @kite/csat do that. This is the way: "csat.survey", "csat.stay", "ticket".',
        'if you want this, add "ticket" to mayHold["@kite/csat"] in app.config.json. Otherwise tell the author of the plugin to write "cascade" or "unlink".',
      ],
    ]);
  }
});
