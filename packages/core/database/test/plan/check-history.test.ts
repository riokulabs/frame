// S-023.2 and RFC 18 rule 27: a branch without a finished migration is found.
import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Model } from "@unpublished/schema";
import { checkHistory, finishMigration, lateUniqueIn, planMigration } from "../../src/plan/plan.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection as collection, realModel as modelOf } from "../fixtures/real-model.ts";

const note = collection(app("col_note"), "note", []);
const team = collection(app("col_team"), "team", []);
const survey = collection(csat("col_survey"), "csat.survey", []);
const byExample = { csat: "@example/csat" };

async function emptyApp(t: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "check-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}
async function finished(folder: string, model: Model, slug: string, packages = {}): Promise<void> {
  assert.ok((await planMigration(folder, model, packages)).ok);
  assert.ok((await finishMigration(folder, { slug })).ok);
}
const missing = {
  code: "migration.missing",
  message: "The schema of the app differs from its last finished migration.",
  where: [{ file: "migrations" }],
  fix: "Plan a migration and finish it.",
};

test("an app without collections needs no migration, and one with a collection does", async (t) => {
  const folder = await emptyApp(t);
  assert.deepEqual(await checkHistory(folder, modelOf(), {}), []);
  assert.deepEqual(await checkHistory(folder, modelOf(note), {}), [missing]);
});

test("S-023.2: an unfinished migration, and a finished one", async (t) => {
  const folder = await emptyApp(t);
  await planMigration(folder, modelOf(note), {});
  assert.deepEqual(await checkHistory(folder, modelOf(note), {}), [
    {
      code: "migration.unfinished",
      message: "The migration next.json is not finished.",
      where: [{ file: "migrations/next.json" }],
      fix: "Finish it, or remove it if nothing changed.",
    },
  ]);
  await finishMigration(folder, { slug: "note" });
  assert.deepEqual(await checkHistory(folder, modelOf(note), {}), []);
});

test("S-023.2: the model differs, also in what cannot be planned or by its package alone", async (t) => {
  const folder = await emptyApp(t);
  const model = modelOf(note, survey);
  await finished(folder, model, "both", byExample);
  assert.deepEqual(await checkHistory(folder, model, byExample), []);
  assert.deepEqual(await checkHistory(folder, modelOf(note, team, survey), byExample), [missing]);
  assert.deepEqual(await checkHistory(folder, modelOf({ ...note, mode: "append-only" }, survey), byExample), [missing]);
  assert.deepEqual(await checkHistory(folder, model, { csat: "@other/csat" }), [missing]);
});

test("S-023.2: two branches each finished a migration from the same model", async (t) => {
  const main = await emptyApp(t);
  const branch = await emptyApp(t);
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 22, 10, 30) });
  await finished(main, modelOf(note), "note");
  await cp(main, branch, { recursive: true });
  await finished(main, modelOf(note, team), "team");
  await finished(branch, modelOf(note, survey), "survey", byExample);
  await cp(branch, main, { recursive: true });
  const problems = await checkHistory(main, modelOf(note, team, survey), byExample);
  assert.deepEqual(
    problems.map(({ code, where }) => [code, where]),
    [
      [
        "migration.wrong_start",
        [{ file: "migrations/20261222103000-survey.json" }, { file: "migrations/20261222103000-team.json" }],
      ],
    ],
  );
});

test("a unique field that a plugin adds to a collection that is there: the advice names the plugin", async (t) => {
  const folder = await emptyApp(t);
  await finished(folder, modelOf(note), "note");
  const score = { ...csat("fld_score"), name: "csat_score", type: "integer", required: false, unique: true } as const;
  const problems = await lateUniqueIn(folder, modelOf({ ...note, fields: [score] }), byExample);
  assert.deepEqual(
    problems.map(({ where, fix }) => [where, fix]),
    [
      [
        [{ place: "note: fields: csat_score: unique" }],
        "The plugin @example/csat adds this field. Tell its author, or take the plugin out.",
      ],
    ],
  );
});
