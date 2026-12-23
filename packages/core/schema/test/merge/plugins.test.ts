import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Collection, mergeSchema, type Ref, readSchema } from "@unpublished/schema";
import { appWith } from "../support/schema-folders.ts";
import { exampleFiles, exampleModel } from "./fixtures/example-app.ts";
import { modelOf, named, orders, pluginWith } from "./support/merge-files.ts";

const file = "schema/survey.json";
const text = (id: string, name: string) => ({ id, name, type: "text", personal: false });
const to = (id: string, target: string) => ({ id, name: "to", type: "relation", target, personal: false });

const csat = pluginWith("csat", {
  [file]: named("csat.survey", [
    { ...to("fld_skip", "ticket"), onDelete: "cascade" },
    { id: "fld_score", name: "score", type: "integer", min: 1, max: 5, personal: false },
  ]),
});
const drafts = pluginWith(
  "drafts",
  { "schema/note.json": named("drafts.note", [to("fld_skip", "csat.survey")]) },
  { mayHold: ["csat.survey", "ticket"] },
);
const silent = pluginWith("silent", {}, { schema: undefined });

const ref = (owner: string, id: string): Ref => ({ owner, id });
const inWorkspace = { scope: "workspace", mode: "normal", extendable: true, indexes: [] } as const;
const relation = { name: "to", type: "relation", personal: false, required: false, unique: false } as const;
const survey: Collection = {
  ...{ ...ref("csat", "col_survey"), name: "csat.survey", plural: "surveys", ...inWorkspace },
  fields: [
    {
      ...{ ...ref("csat", "fld_skip"), ...relation },
      ...{ target: ref("app", "col_ticket01"), global: false, onDelete: "cascade" },
    },
    {
      ...{ ...ref("csat", "fld_score"), name: "score", type: "integer", personal: false },
      ...{ required: false, unique: false, min: 1, max: 5 },
    },
  ],
  pointedAtBy: [{ collection: ref("drafts", "col_survey"), field: ref("drafts", "fld_skip") }],
};
const note: Collection = {
  ...{ ...ref("drafts", "col_survey"), name: "drafts.note", plural: "surveys", ...inWorkspace },
  fields: [
    {
      ...{ ...ref("drafts", "fld_skip"), ...relation },
      ...{ target: ref("csat", "col_survey"), global: false, onDelete: "restrict" },
    },
  ],
  pointedAtBy: [],
};
/** What the app has in the model: all as without `csat`, but `ticket` says that the survey points to it. */
const ofApp = exampleModel.collections.map((one) =>
  one.name === "ticket"
    ? {
        ...one,
        pointedAtBy: [{ collection: ref("csat", "col_survey"), field: ref("csat", "fld_skip") }, ...one.pointedAtBy],
      }
    : one,
);

test("S-021.1 collections of plugins join the model, the same for every order of the plugins", () => {
  const { hash } = modelOf(exampleFiles, [csat, drafts, silent]);
  assert.notEqual(hash, exampleModel.hash);
  const [customer, ...others] = ofApp;
  for (const plugins of orders([csat, drafts, silent])) {
    const model = modelOf(exampleFiles, plugins);
    assert.deepEqual(model, { ...exampleModel, hash, collections: [survey, customer, note, ...others] });
  }
});

test("S-021.5 a plugin changes nothing of the app but what points to its collections", () => {
  const { collections, core } = modelOf(exampleFiles, [csat]);
  assert.deepEqual(
    collections.filter(({ owner }) => owner === "app"),
    ofApp,
  );
  assert.deepEqual(core, exampleModel.core);
});

test("S-021.1 the package of a plugin and the paths of its files are not in the hash", () => {
  const moved = pluginWith("csat", { "schema/deep/other.json": named("csat.survey") }, { name: "csat-fork" });
  const { hash } = modelOf(exampleFiles, [pluginWith("csat", { [file]: named("csat.survey") })]);
  assert.equal(modelOf(exampleFiles, [moved]).hash, hash);
  const changed = pluginWith("csat", { [file]: named("csat.survey", [text("fld_1", "a")]) });
  assert.notEqual(modelOf(exampleFiles, [changed]).hash, hash);
});

test("S-021.3 the app and a plugin may use the same IDs and plurals", () => {
  const status = {
    ...{ id: "fld_1", name: "status", type: "state", personal: false, initial: "x", transitions: [] },
    states: [{ id: "st_1", name: "x", category: "new" }],
  };
  const { collections } = modelOf({ [file]: named("survey", [status]) }, [
    pluginWith("csat", { [file]: named("csat.survey", [status]) }),
  ]);
  assert.deepEqual(
    collections.map(({ owner, id, plural, fields: [field] }) => [
      ...[owner, id, plural, field?.owner, field?.id],
      field?.type === "state" && field.initial,
    ]),
    ["csat", "app"].map((owner) => [owner, "col_survey", "surveys", owner, "fld_1", { owner, id: "st_1" }]),
  );
});

test("S-021.1 merging never runs the code of a plugin", async () => {
  const code = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';
  const folder = appWith({
    "package.json": '{ "name": "csat", "type": "module", "exports": "./index.js" }',
    "index.js": code,
    [file]: JSON.stringify(named("csat.survey")),
  });
  const app = await readSchema(appWith({}));
  assert(app.ok);
  const read = await readSchema(folder);
  const outcome = mergeSchema(app.version, [{ name: "csat", key: "csat", schema: ["csat.survey"], read }]);
  assert.equal(outcome.ok, true);
  assert.equal(existsSync(join(folder, "ran")), false);
});
