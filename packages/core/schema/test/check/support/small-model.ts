// A small model with one of each kind, and what `checkModel` says when a part of it is changed.
import assert from "node:assert/strict";
import { checkModel } from "@unpublished/schema";
import { collection, modelOf, named, pluginWith } from "../../merge/support/merge-files.ts";

// biome-ignore lint/suspicious/noExplicitAny: a test puts anything anywhere.
export type Loose = any;

const text = (id: string, name: string, rest: object = {}) => ({ id, name, type: "text", ...rest });
const to = (id: string, target: string, rest: object = {}) => ({ id, name: "to", type: "relation", target, ...rest });

/** `note` with one field of each kind that matters here, `plan`, which is global, and a collection of a plugin. */
const survey = pluginWith(
  "csat",
  { "schema/survey.json": named("csat.survey", [to("fld_to", "note")]) },
  { mayHold: ["note"] },
);
export const model = modelOf(
  {
    "schema/note.json": collection(
      "note",
      [
        to("fld_plan", "plan"),
        text("fld_body", "body"),
        { id: "fld_size", name: "size", type: "integer", min: 1, max: 5, default: 2 },
        {
          ...{ id: "fld_state", name: "state", type: "state", initial: "open" },
          states: [
            { id: "st_open", name: "open", category: "active" },
            { id: "st_done", name: "closed", category: "done", effects: ["locked"] },
          ],
          transitions: [{ action: "close", from: ["open"], to: "closed", require: ["body"], event: "closed" }],
        },
      ],
      { title: "body", indexes: [["size", "createdAt"]] },
    ),
    "schema/plan.json": collection("plan", [], { scope: "global" }),
    "schema/task.json": collection("task", [to("fld_note", "note", { onDelete: "cascade" })]),
  },
  [survey],
);
export const [csat, note, plan, task] = [
  "collections[0]",
  "collections[1]",
  "collections[2]",
  "collections[3]",
] as const;

/** The code and places of each problem, after this change to a copy of the model. */
export function refusalsOf(change: (model: Loose) => void, further: unknown = []): unknown[] {
  // As from a file: a merged model has one and the same object wherever it names a field.
  const changed = JSON.parse(JSON.stringify(model));
  change(changed);
  const outcome = checkModel(changed, further);
  assert.ok(!outcome.ok, "it was let through");
  return outcome.problems.map(({ code, where }) => {
    assert.ok(where.every((at) => Object.keys(at).every((key) => key === "place")));
    return [code, ...where.map(({ place }) => place)];
  });
}

/** What a disabled plugin left behind: `drafts.note` points to `task`, and `drafts.page` to `drafts.note`. */
export const drafts = modelOf({ "schema/task.json": collection("task", []) }, [
  pluginWith(
    "drafts",
    {
      "schema/note.json": named("drafts.note", [to("fld_task", "task")]),
      "schema/page.json": named("drafts.page", [to("fld_note", "drafts.note")], { id: "col_page", plural: "pages" }),
    },
    { mayHold: ["task"] },
  ),
]).collections.filter(({ owner }) => owner === "drafts");
