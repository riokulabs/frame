// S-023.3 and RFC 18 rules 1, 23 to 26 and 30: a migration is finished only with a yes for each loss.
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Field, Model } from "@unpublished/schema";
import {
  type Answers,
  type Change,
  type ChangeRef,
  finishMigration,
  planMigration,
  readHistory,
} from "../../src/plan/plan.ts";
import { app, csat } from "../fixtures/helpdesk-model.ts";
import { realCollection as collection, realModel as modelOf } from "../fixtures/real-model.ts";

const text = (name: string, rest: object = {}) =>
  ({ ...app(`fld_${name}`), name, type: "text", required: false, ...rest }) as Field;
const ticketOf = (...fields: Field[]) => collection(app("col_ticket"), "ticket", fields);
const ticket = app("col_ticket");
const survey = collection(csat("col_survey"), "csat.survey", [{ ...text("note"), ...csat("fld_note") }]);
const start = collection(app("col_start"), "start", []);
const byExample = { csat: "@example/csat" };
const byOther = { csat: "@other/csat" };
const slug = "step";
const done = (file: string) => ({ ok: true, file: `migrations/${file}.json` });

/** An app at 10:30 on 22 December 2026, whose finished migration left this model. */
async function appWith(t: TestContext, model: Model, packages = {}): Promise<string> {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 22, 10, 30) });
  const folder = await mkdtemp(join(tmpdir(), "finish-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await plan(folder, model, packages);
  assert.deepEqual(await finishMigration(folder, { slug: "first" }), done("20261222103000-first"));
  t.mock.timers.tick(60_000);
  return folder;
}

async function plan(folder: string, model: Model, packages = {}, answers?: Answers): Promise<void> {
  const outcome = await planMigration(folder, model, packages, answers);
  assert.ok(outcome.ok && outcome.migration, JSON.stringify(outcome));
}

const filesOf = async (folder: string) => (await readdir(join(folder, "migrations"))).toSorted();
const both = ["20261222103000-first.json", "next.json"];
const nextOf = (folder: string) => readFile(join(folder, "migrations/next.json"), "utf8");

const loss = (place: string, message: string) => ({
  ...{ code: "migration.confirm_loss", message, where: [{ file: "migrations/next.json", place }] },
  fix: "Say yes to this change, or take it back.",
});
const lossOf = (name: string) =>
  loss(`ticket: fields: ${name}`, `This removes the field ${name} of ticket (owner app), with everything in it.`);
const remove = (field: string): ChangeRef => ({ collection: ticket, field: app(field), change: "remove" });

test("S-023.3: a loss without a yes stays unfinished, and with one it is finished", async (t) => {
  const folder = await appWith(t, modelOf(ticketOf(text("subject"), text("resolution"))));
  const model = modelOf(ticketOf(text("subject")));
  await plan(folder, model);
  assert.deepEqual(await finishMigration(folder, { slug }), { ok: false, problems: [lossOf("resolution")] });
  assert.deepEqual(await filesOf(folder), both);

  await plan(folder, model, {}, { confirm: [remove("fld_resolution")] });
  assert.deepEqual(await finishMigration(folder, { slug }), done("20261222103100-step"));
  const read = await readHistory(folder);
  assert.ok(read.ok);
  assert.deepEqual(
    read.history.finished.map(({ name, migration }) => [name, migration.changes.map(({ confirmed }) => confirmed)]),
    [
      ["20261222103000-first", [undefined]],
      ["20261222103100-step", [true]],
    ],
  );
  assert.deepEqual(await filesOf(folder), ["20261222103000-first.json", "20261222103100-step.json"]);
});

test("S-023.3: a yes for `resolution` does not cover `priority`", async (t) => {
  const folder = await appWith(t, modelOf(ticketOf(text("priority"), text("resolution"))));
  await plan(folder, modelOf(ticketOf(text("priority"))), {}, { confirm: [remove("fld_resolution")] });
  await plan(folder, modelOf(ticketOf()));
  assert.deepEqual(await finishMigration(folder, { slug }), { ok: false, problems: [lossOf("priority")] });
});

test("S-023.3: every other loss needs its yes too, also one of a plugin", async (t) => {
  const team = (onDelete: string) =>
    text("team", { type: "relation", target: ticket, global: false, onDelete, unique: false });
  const folder = await appWith(
    t,
    modelOf(ticketOf(team("restrict"), text("body")), survey, collection(app("col_a"), "a", [])),
    byExample,
  );
  await plan(
    folder,
    modelOf(ticketOf(team("cascade"), text("body", { personal: false })), { ...survey, fields: [] }),
    byExample,
  );
  assert.deepEqual(await finishMigration(folder, { slug }), {
    ok: false,
    problems: [
      loss(
        "csat.survey: fields: note",
        "This removes the field note of csat.survey (owner csat), with everything in it.",
      ),
      loss(
        "ticket: fields: team: onDelete",
        "With the relation team of ticket (owner app) on cascade, records can be deleted along with others.",
      ),
      loss(
        "ticket: fields: body: personal",
        "The field body of ticket (owner app) no longer counts as personal. " +
          "When the data of a person has to be erased, it is not found.",
      ),
      loss("a", "This removes the collection a (owner app), with all its fields and records."),
    ],
  });
});

test("S-023.3: a yes counts only for the collection, field, owner and part that it names", async (t) => {
  const twin = (removed: boolean) => collection(app("col_twin"), "twin", removed ? [] : [text("twin")]);
  const team = (onDelete: string, personal: boolean) =>
    text("team", { type: "relation", target: ticket, global: false, onDelete, personal, unique: false });
  const before = modelOf(ticketOf(team("restrict", true), text("body")), twin(false), survey);
  const folder = await appWith(t, before, byExample);
  const after = modelOf(ticketOf(team("cascade", false), text("more")), twin(true), { ...survey, fields: [] });
  const confirm: ChangeRef[] = [
    { collection: ticket, field: app("fld_team"), part: "onDelete", change: "rule" },
    { collection: ticket, field: app("fld_more"), change: "add" }, // No loss, so it stays without a mark.
    { collection: app("col_twin"), field: app("fld_twin"), change: "remove" },
    { collection: csat("col_survey"), field: csat("fld_note"), change: "remove" },
  ];
  const elsewhere: ChangeRef[] = [
    { collection: app("col_twin"), field: app("fld_body"), change: "remove" },
    { collection: csat("col_twin"), field: app("fld_twin"), change: "remove" },
    { collection: csat("col_survey"), field: app("fld_note"), change: "remove" },
    { collection: ticket, field: app("fld_team"), change: "rule" },
  ];
  for (const ref of elsewhere) {
    const outcome = await planMigration(folder, after, byExample, { confirm: [ref] });
    assert.deepEqual(!outcome.ok && outcome.problems.map(({ code }) => code), ["migration.unknown_change"]);
  }
  await plan(folder, after, byExample, { confirm });
  const { changes } = JSON.parse(await nextOf(folder));
  assert.deepEqual(
    changes.map(({ collection, field, part, confirmed }: Change) => [collection.id, field, part, confirmed]),
    [
      ["col_survey", csat("fld_note"), undefined, true],
      ["col_ticket", app("fld_more"), undefined, undefined],
      ["col_ticket", app("fld_team"), "onDelete", true],
      ["col_ticket", app("fld_team"), "personal", undefined],
      ["col_ticket", app("fld_body"), undefined, undefined],
      ["col_twin", app("fld_twin"), undefined, true],
    ],
  );
});

test("a yes in the file that is not `true` is none", async (t) => {
  const folder = await appWith(t, modelOf(ticketOf(text("resolution"))));
  await plan(folder, modelOf(ticketOf()));
  const next = JSON.parse(await nextOf(folder));
  next.changes[0].confirmed = "no";
  await writeFile(join(folder, "migrations/next.json"), JSON.stringify(next));
  assert.deepEqual(await finishMigration(folder, { slug }), { ok: false, problems: [lossOf("resolution")] });
});

test("rule 24: one yes for a removed collection covers its fields", async (t) => {
  const folder = await appWith(t, modelOf(ticketOf(text("subject"), text("resolution"))));
  await plan(folder, modelOf(), {}, { confirm: [{ collection: ticket, change: "remove" }] });
  assert.deepEqual(await finishMigration(folder, { slug }), done("20261222103100-step"));
});

test("rule 25: a yes for a change that is not in the plan names those that need one, and writes nothing", async (t) => {
  const folder = await appWith(t, modelOf(ticketOf(text("subject"), text("resolution"))));
  const model = modelOf(ticketOf(text("subject")));
  await plan(folder, model);
  const old = await nextOf(folder);
  const answers: Answers = {
    confirm: [
      remove("fld_resolution"),
      remove("fld_\n"),
      { collection: ticket, field: app("fld_resolution"), change: "rename" },
    ],
    adopt: [{ key: "csat", to: "@other/csat" }],
  };
  const unknown = (message: string) => ({
    ...{ code: "migration.unknown_change", message, where: [{ file: "migrations/next.json" }] },
    fix: "Say yes to one of these: remove app col_ticket fld_resolution.",
  });
  assert.deepEqual(await planMigration(folder, model, {}, answers), {
    ok: false,
    problems: [
      unknown('This plan has no change "remove app col_ticket "fld_\\n"".'),
      unknown('This plan has no change "rename app col_ticket fld_resolution".'),
      unknown("In this plan, csat does not go to the package @other/csat."),
    ],
  });
  assert.equal(await nextOf(folder), old);
});

test("rule 25: also when nothing changes at all", async (t) => {
  const model = modelOf(ticketOf(text("subject")));
  const folder = await appWith(t, model);
  assert.deepEqual(await planMigration(folder, model, {}, { confirm: [remove("fld_subject")] }), {
    ok: false,
    problems: [
      {
        ...{ code: "migration.unknown_change", where: [{ file: "migrations/next.json" }] },
        message: 'This plan has no change "remove app col_ticket fld_subject".',
        fix: "Take this yes back: no change of this plan needs one.",
      },
    ],
  });
});

test("rule 30: the records of a plugin go to another package only with a yes for this package", async (t) => {
  const folder = await appWith(t, modelOf(survey), byExample);
  await plan(folder, modelOf(survey), byOther);
  assert.deepEqual(await finishMigration(folder, { slug }), {
    ok: false,
    problems: [
      {
        code: "migration.confirm_package",
        message: "The plugin csat comes from @other/csat now. It gets everything that @example/csat stored.",
        where: [{ file: "migrations/next.json", place: "adopted: csat" }],
        fix: "Say yes if @other/csat may have these records. Otherwise take it out.",
      },
    ],
  });
  const third = await planMigration(folder, modelOf(survey), byOther, { adopt: [{ key: "csat", to: "@third/csat" }] });
  assert.deepEqual(!third.ok && third.problems.map(({ code }) => code), ["migration.unknown_change"]);
  await plan(folder, modelOf(survey), byOther, { adopt: [{ key: "csat", to: "@other/csat" }] });
  assert.deepEqual(await finishMigration(folder, { slug }), done("20261222103100-step"));

  await plan(folder, modelOf(survey), byExample); // Back again needs a new one.
  const back = await finishMigration(folder, { slug });
  assert.deepEqual(!back.ok && back.problems.map(({ code }) => code), ["migration.confirm_package"]);
});

test("rule 26: another migration was finished since the plan", async (t) => {
  const folder = await appWith(t, modelOf(start));
  await plan(folder, modelOf(start, ticketOf()));
  const old = await nextOf(folder);
  await plan(folder, modelOf(start, survey), byExample);
  await finishMigration(folder, { slug: "survey" });
  await writeFile(join(folder, "migrations/next.json"), old); // It comes back with another branch.
  assert.deepEqual(await finishMigration(folder, { slug }), {
    ok: false,
    problems: [
      {
        code: "migration.wrong_start",
        message: "The migration 20261222103100-survey was finished after this plan was made.",
        where: [{ file: "migrations/next.json" }, { file: "migrations/20261222103100-survey.json" }],
        fix: "Plan again.",
      },
    ],
  });
  const files = ["20261222103000-first.json", "20261222103100-survey.json"];
  assert.deepEqual(await filesOf(folder), [...files, "next.json"]);
  await Promise.all(files.map((file) => rm(join(folder, "migrations", file))));
  const alone = await finishMigration(folder, { slug });
  assert.equal(!alone.ok && alone.problems[0]?.message, "The migration that this plan follows is not there.");
});

test("rule 26: it ended before `next.json` was removed, and the second call only does that", async (t) => {
  const folder = await appWith(t, modelOf(start));
  await plan(folder, modelOf(start, ticketOf()));
  const old = await nextOf(folder);
  await finishMigration(folder, { slug });
  await writeFile(join(folder, "migrations/next.json"), old);
  t.mock.timers.tick(60_000);
  assert.deepEqual(await finishMigration(folder, { slug: "again" }), done("20261222103100-step"));
  assert.deepEqual(await filesOf(folder), ["20261222103000-first.json", "20261222103100-step.json"]);
});

test("two migrations with one slug within a second: the second does not take the place of the first", async (t) => {
  const folder = await appWith(t, modelOf(start));
  await plan(folder, modelOf(start, ticketOf()));
  await finishMigration(folder, { slug });
  await plan(folder, modelOf(start, ticketOf(text("subject"))));
  assert.deepEqual(await finishMigration(folder, { slug }), done("20261222103101-step"));
});

test("without a plan there is nothing to finish", async (t) => {
  const outcome = await finishMigration(await appWith(t, modelOf(start)), { slug });
  const problem = { code: "migration.missing", message: "There is no unfinished migration.", fix: "Plan one first." };
  assert.deepEqual(!outcome.ok && outcome.problems, [{ ...problem, where: [{ file: "migrations/next.json" }] }]);
});

test("rule 1: a slug has 1 to 40 small letters, digits and hyphens", async (t) => {
  const folder = await appWith(t, modelOf(start));
  await plan(folder, modelOf(start, ticketOf()));
  for (const wrong of ["", "a".repeat(41), "Due", "due dates", "../due", "due\n", "für"]) {
    await assert.rejects(finishMigration(folder, { slug: wrong }), {
      name: "RangeError",
      message: /^A slug has 1 to 40/,
    });
  }
  assert.equal((await finishMigration(folder, { slug: `2-${"a".repeat(38)}` })).ok, true);
});
