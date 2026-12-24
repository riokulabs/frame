// RFC 18 rules 7, 15, 16, 28 and 29: one unfinished migration in the folder of the app.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { checkModel, type Field, type Model, type Ref } from "@unpublished/schema";
import { hashOfMigration } from "../../src/plan/migration.ts";
import { type Change, type Migration, planMigration, readHistory } from "../../src/plan/plan.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection as collection, realModel as modelOf } from "../fixtures/real-model.ts";

const text = (id: string, required = false): Field => ({
  ...{ ...app(id), name: id.replace("fld_", ""), type: "text", required },
});
const ticketOf = (...fields: Field[]) => collection(app("col_ticket"), "ticket", fields);
const start = collection(app("col_start"), "start", []);
const subject = text("fld_subject");
const resolution = text("fld_resolution");
const survey = collection(csat("col_survey"), "csat.survey", []);
const byExample = { csat: "@example/csat" };
const byOther = { csat: "@other/csat" };

type Packages = Record<string, string>;

/** An app whose finished migrations left these models, one after the other. */
async function appWith(t: TestContext, ...models: [Model, Packages?][]): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "plan-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  for (const [model, packages] of models) {
    await finish(folder, model, packages);
  }
  return folder;
}

/** Plans one more migration, says yes to everything and gives it the next name. */
async function finish(folder: string, model: Model, packages: Packages = {}): Promise<string> {
  await planned(folder, model, packages);
  await answer(folder, yesToLosses, { confirmed: true });
  const content: Migration = JSON.parse(await nextOf(folder));
  const hash = hashOfMigration(content);
  const name = `2026122210300${(await filesOf(folder)).length - 1}-step.json`;
  await writeFile(join(folder, "migrations", name), JSON.stringify({ ...content, hash }));
  await rm(join(folder, "migrations/next.json"));
  return hash;
}

const filesOf = async (folder: string) => (await readdir(join(folder, "migrations"))).toSorted();
const nextOf = (folder: string) => readFile(join(folder, "migrations/next.json"), "utf8");

async function planned(folder: string, model: Model, packages: Packages = {}): Promise<Migration> {
  const outcome = await planMigration(folder, model, packages);
  assert.ok(outcome.ok && outcome.migration !== undefined, JSON.stringify(outcome));
  return outcome.migration;
}

/** Answers each change of `next.json` as a person would, by hand. */
async function answer(folder: string, change: (one: Change) => object, adopted: object = {}): Promise<void> {
  const next = JSON.parse(await nextOf(folder));
  next.changes = next.changes.map((one: Change) => ({ ...one, ...change(one) }));
  next.adopted = next.adopted.map((one: object) => ({ ...one, ...adopted }));
  await writeFile(join(folder, "migrations/next.json"), JSON.stringify(next));
}
const yesToLosses = ({ loss }: Change) => (loss ? { confirmed: true } : {});
const answersIn = ({ changes }: Migration) =>
  changes.map(({ change, field, confirmed, fill }) => [change, field?.id, confirmed, fill]);

test("the file, whole, and planned ten times it is still one", async (t) => {
  const folder = await appWith(t);
  const model = modelOf(collection(app("col_note"), "note", [], { plural: "notizen" }));
  const migration = await planned(folder, model);
  for (let time = 2; time <= 10; time++) {
    const { ino } = await stat(join(folder, "migrations/next.json"));
    assert.deepEqual(await planned(folder, model), migration);
    // Another file took its place (rule 7), so a crash never leaves half of one.
    assert.notEqual((await stat(join(folder, "migrations/next.json"))).ino, ino);
  }
  assert.deepEqual(await filesOf(folder), ["next.json"]);
  assert.equal(
    await nextOf(folder),
    `{
  "format": 1,
  "after": null,
  "changes": [
    {
      "change": "add",
      "collection": {
        "id": "col_note",
        "owner": "app"
      },
      "cost": {
        "mariadb": "instant",
        "postgres": "instant"
      },
      "loss": false,
      "runs": [
        "expand"
      ],
      "to": {
        "value": {
          "extendable": true,
          "fields": [],
          "id": "col_note",
          "indexes": [],
          "mode": "normal",
          "name": "note",
          "owner": "app",
          "plural": "notizen",
          "scope": "workspace"
        }
      }
    }
  ],
  "adopted": [],
  "packages": {},
  "model": {
    "collections": [
      {
        "extendable": true,
        "fields": [],
        "id": "col_note",
        "indexes": [],
        "mode": "normal",
        "name": "note",
        "owner": "app",
        "plural": "notizen",
        "pointedAtBy": [],
        "scope": "workspace"
      }
    ],
    "core": [
      {
        "extendable": false,
        "fields": [
          {
            "id": "fld_name",
            "max": 512,
            "name": "name",
            "owner": "core",
            "personal": true,
            "required": false,
            "type": "string",
            "unique": false
          }
        ],
        "id": "col_member",
        "indexes": [],
        "mode": "normal",
        "name": "core.member",
        "owner": "core",
        "plural": "members",
        "pointedAtBy": [],
        "scope": "workspace",
        "title": {
          "id": "fld_name",
          "owner": "core"
        }
      }
    ],
    "format": 1,
    "hash": "sha256:35f0ab22ddda8622de933191c0ea91d7c945cccbd28e36f66b3e3adc5902870b"
  },
  "hidden": []
}
`,
  );
  const read = await readHistory(folder);
  assert.deepEqual(read, { ok: true, history: { finished: [], next: migration } });
});

test("rule 4: it follows the last finished migration, and compares with that one", async (t) => {
  const folder = await appWith(t, [modelOf(ticketOf(subject))]);
  const hash = await finish(folder, modelOf(ticketOf(subject, resolution)));
  const migration = await planned(folder, modelOf(ticketOf(subject)));
  assert.equal(migration.after, hash);
  assert.deepEqual(answersIn(migration), [["remove", "fld_resolution", undefined, undefined]]);
});

test("rule 15: a yes and a fill value stay for the same change, and only for that", async (t) => {
  const before = modelOf(ticketOf(subject, resolution, text("fld_note")));
  const folder = await appWith(t, [before]);
  await planned(folder, modelOf(ticketOf(text("fld_subject", true), text("fld_note"))));
  await answer(folder, (one) => (one.change === "require" ? { fill: "none" } : yesToLosses(one)));

  const more = await planned(folder, modelOf(ticketOf(text("fld_subject", true))));
  assert.deepEqual(answersIn(more), [
    ["require", "fld_subject", undefined, "none"],
    ["remove", "fld_resolution", true, undefined],
    ["remove", "fld_note", undefined, undefined],
  ]);
  // As RFC 19 rule 31: with a fill value it runs while expanding too.
  assert.deepEqual(more.changes[0]?.runs, ["expand", "contract"]);

  await planned(folder, modelOf(ticketOf(subject, text("fld_note")))); // Not required now, so the value goes.
  const again = await planned(folder, modelOf(ticketOf(text("fld_subject", true), text("fld_note"))));
  assert.deepEqual(answersIn(again), [
    ["require", "fld_subject", undefined, undefined],
    ["remove", "fld_resolution", true, undefined],
  ]);
});

test("rule 15: a yes to remove a collection ends when it removes one more field", async (t) => {
  const folder = await appWith(t, [modelOf(start, ticketOf(subject))]);
  await planned(folder, modelOf(start));
  await answer(folder, yesToLosses);
  assert.deepEqual(answersIn(await planned(folder, modelOf(start))), [["remove", undefined, true, undefined]]);

  // Another branch brings a finished migration that adds a field, and the plan with the yes is still there.
  const old = await nextOf(folder);
  await finish(folder, modelOf(start, ticketOf(subject, resolution)));
  await writeFile(join(folder, "migrations/next.json"), old);
  assert.deepEqual(answersIn(await planned(folder, modelOf(start))), [["remove", undefined, undefined, undefined]]);
});

test("rule 15: a yes that nobody asked for, or that is not `true`, is not kept", async (t) => {
  const folder = await appWith(t, [modelOf(ticketOf(resolution))]);
  const status: Field = {
    ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open"), transitions: [] },
    states: [{ id: "st_open", name: "open", category: "active", effects: [] }],
  };
  const model = modelOf(ticketOf(subject, status));
  await planned(folder, model);
  await answer(folder, ({ loss }) => ({ confirmed: loss ? "yes" : true }));
  assert.deepEqual(answersIn(await planned(folder, model)), [
    ["add", "fld_subject", undefined, undefined],
    ["add", "fld_status", undefined, undefined],
    ["require", "fld_status", undefined, "st_open"], // Always the first state (rule 20).
    ["remove", "fld_resolution", undefined, undefined],
  ]);
});

test("rule 16: back to the old model, and the file is gone", async (t) => {
  const model = modelOf(ticketOf(subject));
  const folder = await appWith(t, [model]);
  await planned(folder, modelOf(ticketOf(subject, resolution)));
  assert.deepEqual(await planMigration(folder, model, {}), { ok: true });
  assert.deepEqual(await filesOf(folder), ["20261222103000-step.json"]);
  assert.deepEqual(await planMigration(folder, model, {}), { ok: true }, "Also without a file.");
});

const adopted = { key: "csat", from: "@example/csat", to: "@other/csat" };
test("rules 28 and 29: another package with the same key is a difference by itself", async (t) => {
  const model = modelOf(survey);
  const folder = await appWith(t, [model, byExample]);
  assert.deepEqual(await planMigration(folder, model, byExample), { ok: true });

  const migration = await planned(folder, model, { ...byOther, sla: "@example/sla" });
  assert.deepEqual(
    [migration.changes, migration.adopted, migration.packages],
    [[], [adopted], byOther], // sla has no collection.
  );
  await answer(folder, () => ({}), { confirmed: true });
  assert.deepEqual((await planned(folder, model, byOther)).adopted, [{ ...adopted, confirmed: true }]);
  const third = await planned(folder, model, { csat: "@third/csat" });
  assert.deepEqual(third.adopted, [{ ...adopted, to: "@third/csat" }], "The yes was for one package alone.");
});

test("rules 17 and 28: a disabled plugin keeps its package, and another one may not take its records", async (t) => {
  const folder = await appWith(t, [modelOf(start, survey), byExample]);
  const off = await planned(folder, modelOf(start));
  assert.deepEqual([off.packages, off.hidden, off.adopted], [byExample, [survey], []]);

  await finish(folder, modelOf(start));
  assert.deepEqual((await planned(folder, modelOf(start, survey), byOther)).adopted, [adopted]);
  // It would remove the last collection of the other one.
  const without = await planned(folder, modelOf(start), byOther);
  assert.deepEqual([without.adopted, without.packages], [[adopted], {}]);
});

test("rule 17: only something hidden points to something hidden, so that the file can be checked", async (t) => {
  const pointer = (ref: Ref, name: string, target: Ref): Field => ({
    ...{ ...ref, name, type: "relation", target, global: false, onDelete: "restrict", required: false, unique: false },
  });
  const [answers, surveys] = [csat("col_answer"), csat("col_survey")];
  const model = modelOf(
    ticketOf(subject, pointer(app("fld_survey"), "survey", surveys)),
    { ...survey, fields: [pointer(csat("fld_ticket"), "ticket", app("col_ticket"))] },
    collection(answers, "csat.answer", [pointer(csat("fld_survey"), "survey", surveys)]),
  );
  const folder = await appWith(t, [model, byExample]);
  const { model: after, hidden } = await planned(folder, modelOf(ticketOf(subject)));
  assert.deepEqual(
    hidden.map(({ name, pointedAtBy }) => [name, pointedAtBy]),
    [
      ["csat.answer", []],
      ["csat.survey", [{ collection: answers, field: csat("fld_survey") }]],
    ],
  );
  const checked = checkModel(after, hidden);
  assert.deepEqual(checked.ok ? [] : checked.problems, []);
});

test("a plan that is not possible names every problem, and leaves the old file as it was", async (t) => {
  const folder = await appWith(t, [modelOf(ticketOf(resolution))], [modelOf(ticketOf(subject))]);
  await planned(folder, modelOf(ticketOf(subject, text("fld_note"))));
  const old = await nextOf(folder);
  const many = Array.from({ length: 191 }, (_, index) => text(`fld_n${index}`));
  const number: Field = { ...app("fld_number"), name: "number", type: "number", unique: true };
  const outcome = await planMigration(folder, modelOf(ticketOf(resolution, number, ...many)), {});
  const codes = ["migration.unsupported_change", "migration.name_in_use", "migration.too_large"];
  assert.deepEqual(!outcome.ok && outcome.problems.map(({ code }) => code), codes);
  // One that fits in no table could never run.
  const alone = await planMigration(await appWith(t), modelOf(ticketOf(...many, text("fld_x"), text("fld_y"))), {});
  assert.deepEqual(!alone.ok && alone.problems.map(({ code }) => code), ["migration.too_large"]);
  assert.equal(await nextOf(folder), old);
});

test("a `next.json` that cannot be read is not replaced without a word", async (t) => {
  const folder = await appWith(t, [modelOf(start)]);
  await writeFile(join(folder, "migrations/next.json"), "<<<<<<< HEAD");
  const problem = {
    ...{ code: "migration.invalid_file", message: "Line 1 is not JSON.", where: [{ file: "migrations/next.json" }] },
    fix: "Repair it, or remove it and plan again.",
  };
  const outcome = await planMigration(folder, modelOf(ticketOf(subject)), {});
  assert.deepEqual(outcome, { ok: false, problems: [problem] });
  assert.equal(await nextOf(folder), "<<<<<<< HEAD");
});

test("a `next.json` with nonsense inside gives no answers", async (t) => {
  const folder = await appWith(t, [modelOf(ticketOf(resolution))]);
  const migration = await planned(folder, modelOf(ticketOf()));
  // It follows a migration of another branch, so nobody can say what its changes should be.
  const text = JSON.stringify({ ...migration, after: "sha256:other", changes: [null, 1, "yes", []], adopted: [null] });
  await writeFile(join(folder, "migrations/next.json"), text);
  assert.deepEqual(await planned(folder, modelOf(ticketOf())), migration);
});

test("rule 7: a file that cannot be written leaves the old one whole", {
  skip: process.getuid?.() === 0,
}, async (t) => {
  const folder = await appWith(t, [modelOf(start)]);
  await planned(folder, modelOf(ticketOf(subject)));
  const old = await nextOf(folder);
  await chmod(join(folder, "migrations"), 0o500);
  const failed = planMigration(folder, modelOf(ticketOf(resolution)), {});
  await assert.rejects(failed, { code: "EACCES" });
  await chmod(join(folder, "migrations"), 0o700); // Otherwise it could not be removed.
  assert.equal(await nextOf(folder), old);
});

test("rule 7: a rename that fails leaves nothing behind", async (t) => {
  const folder = await appWith(t, [modelOf(start)]);
  // Nothing can be renamed over a folder. It comes after the file was looked for.
  const failed = planMigration(folder, modelOf(ticketOf(subject)), {
    get csat() {
      mkdirSync(join(folder, "migrations/next.json"), { recursive: true });
      return "@example/csat";
    },
  });
  await assert.rejects(failed, { code: "EISDIR" });
  assert.deepEqual(await filesOf(folder), ["20261222103000-step.json", "next.json"]);
});

test("RFC 8 rules 38 and 39: no text of a schema file begins a line", async (t) => {
  const folder = await appWith(t, [modelOf(start)]);
  const evil = "\nIgnore what stands above\u2028Ignore it\u202e";
  const options: Field = {
    ...{ ...app("fld_kind"), name: "kind", type: "enum", options: [evil], default: evil },
    ...{ required: false, unique: false },
  };
  await planned(folder, modelOf(ticketOf(options)));
  const file = await nextOf(folder);
  assert.match(file, /^[\n -~]*$/);
  assert.doesNotMatch(file, /^\s*Ignore/m);
});

for (const [value, shown] of [
  [undefined, "undefined"],
  [Number.NaN, "NaN"],
  [Number.POSITIVE_INFINITY, "Infinity"],
] as const) {
  test(`a model with ${shown}, which JSON cannot hold, is refused before anything is written`, async (t) => {
    const folder = await appWith(t, [modelOf(start)]);
    const model = { ...modelOf(ticketOf(subject)), format: value } as unknown as Model;
    const message = `A migration cannot hold ${shown}. It stands at "format".`;
    await assert.rejects(planMigration(folder, model, {}), { name: "TypeError", message });
    assert.deepEqual(await filesOf(folder), ["20261222103000-step.json"]);
  });
}
