// Whole collections that come, go, are hidden and come back (RFC 18 rules 11, 17 and 18, S-023.3).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field } from "@unpublished/schema";
import { compareModels } from "../../src/plan/compare.ts";
import { app, collection, csat, modelOf, survey } from "../fixtures/helpdesk-model.ts";

const both = (cost: string) => ({ postgres: cost, mariadb: cost });
const nothing = { runs: [], cost: both("nothing"), loss: false };
const csatOn = new Set(["csat"]);
const dueAt: Field = { ...app("fld_due_at"), name: "dueAt", type: "datetime", required: false, unique: false };

const small = collection(app("col_note"), "note", [dueAt]);
const { pointedAtBy: _, ...smallAsStored } = small;

test("S-023: a new collection is one change, and all of a removed one is another", () => {
  const none = { model: modelOf(), hidden: [] };
  assert.deepEqual(compareModels(none, modelOf(small), new Set()), {
    ok: true,
    changes: [
      {
        ...{ collection: app("col_note"), change: "add", to: { value: smallAsStored } },
        ...{ runs: ["expand"], cost: both("instant"), loss: false },
      },
    ],
    hidden: [],
  });
  assert.deepEqual(compareModels({ model: modelOf(small), hidden: [] }, modelOf(), new Set()), {
    ok: true,
    changes: [
      {
        ...{ collection: app("col_note"), change: "remove", from: smallAsStored },
        ...{ runs: ["expand", "contract"], cost: both("removes"), loss: true },
      },
    ],
    hidden: [],
  });
});

const ofSurvey = { collection: csat("col_survey") };
const hide = { ...ofSurvey, change: "hide", runs: ["expand"], cost: both("instant"), loss: false };
const show = { ...ofSurvey, change: "show", runs: ["contract"], cost: both("every-record"), loss: false };
const newerSurvey: Collection = {
  ...survey,
  fields: survey.fields.map((one) => (one.type === "integer" ? { ...one, max: 10 } : one)),
};
const newerScore = { ...ofSurvey, field: csat("fld_score"), part: "max", change: "limit", from: 5, to: 10, ...nothing };
const removedSurvey = {
  ...{ ...ofSurvey, change: "remove", runs: ["expand", "contract"], cost: both("removes"), loss: true },
  from: (({ pointedAtBy: _, ...others }) => others)(survey),
};

/** [what happens to csat, what was in the model, what was hidden, the new model, is csat enabled, the changes, what is hidden] */
const plugin: [string, Collection[], Collection[], Collection[], boolean, object[], Collection[]][] = [
  ["disabled", [survey, small], [], [small], false, [hide], [survey]],
  ["still disabled, while something else changes", [], [survey], [], false, [], [survey]],
  ["back again", [], [survey], [survey], true, [show], []],
  ["back in a newer version", [], [survey], [newerSurvey], true, [show, newerScore], []],
  ["in a newer version, never disabled", [survey], [], [newerSurvey], true, [newerScore], []],
  ["enabled without its last collection", [survey], [], [], true, [removedSurvey], []],
  ["back without its last collection", [], [survey], [], true, [removedSurvey], []],
];
for (const [what, before, hidden, after, isEnabled, changes, expected] of plugin) {
  test(`rules 17 and 18: csat is ${what}`, () => {
    const outcome = compareModels(
      { model: modelOf(...before), hidden },
      modelOf(...after),
      isEnabled ? csatOn : new Set(),
    );
    assert.deepEqual(outcome, { ok: true, changes, hidden: expected });
  });
}

test("rule 17: a hidden collection without a relation has nothing to change in the database", () => {
  const lone = { ...small, ...csat("col_lone"), name: "csat.lone" };
  const outcome = compareModels({ model: modelOf(lone), hidden: [] }, modelOf(), new Set());
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.changes, [{ collection: csat("col_lone"), change: "hide", ...nothing }]);
});
