// S-023 "Limits" and RFC 18 rule 26: what a field that becomes required can get in the records that are there.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Json } from "@unpublished/contracts";
import type { Collection, Field, Model } from "@unpublished/schema";
import { type Change, type ChangeRef, finishMigration, planMigration } from "../../src/plan/plan.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection as collection, realModel as modelOf } from "../fixtures/real-model.ts";

const text = (name: string, rest: object = {}) =>
  ({ ...app(`fld_${name}`), name, type: "text", required: false, ...rest }) as Field;
const ticketOf = (...fields: Field[]) => collection(app("col_ticket"), "ticket", fields);
const ticket = app("col_ticket");
const slug = "step";
const done = (file: string) => ({ ok: true, file: `migrations/${file}.json` });

/** An app at 10:30 on 22 December 2026, whose finished migration left this model. */
async function appWith(t: TestContext, model: Model): Promise<string> {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 22, 10, 30) });
  const folder = await mkdtemp(join(tmpdir(), "finish-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await plan(folder, model);
  assert.deepEqual(await finishMigration(folder, { slug: "first" }), done("20261222103000-first"));
  t.mock.timers.tick(60_000);
  return folder;
}

async function plan(folder: string, model: Model): Promise<void> {
  const outcome = await planMigration(folder, model, {});
  assert.ok(outcome.ok && outcome.migration, JSON.stringify(outcome));
}

const nextOf = (folder: string) => readFile(join(folder, "migrations/next.json"), "utf8");

const string = { type: "string", max: 5, unique: false };
/** [what, the settings of the field, whether its collection is append-only, the fill value, why it is refused] */
const fills: [string, object, boolean, Json, string | undefined][] = [
  ["a text", string, false, "none", undefined],
  ["zero", { type: "integer", min: 0, max: 5, unique: false }, false, 0, undefined],
  ["false", { type: "boolean" }, false, false, undefined],
  ["an amount", { type: "money" }, false, { amount: "0.00", currency: "EUR" }, undefined],
  ["a text that is too long", string, false, "nothing", "It has to be a text of at most 5 characters."],
  ["an empty text", string, false, "", "A required text cannot be empty."],
  ["null", string, false, null, "It has to be a text."],
  [
    "a relation",
    { type: "relation", target: ticket, global: false, onDelete: "restrict", unique: false },
    ...([false, "0197a7e0-0000-7000-8000-000000000000", "No record belongs to every workspace."] as const),
  ],
  ["a unique field", { ...string, unique: true }, false, "none", "Each record needs a value of its own."],
  ["an append-only collection", string, true, "none", "The records of this collection are never edited."],
];
for (const [what, settings, isAppendOnly, value, why] of fills) {
  test(`rule 26: a fill value, ${what}`, async (t) => {
    const of = (required: boolean): Model => {
      const mode: Collection["mode"] = isAppendOnly ? "append-only" : "normal";
      return modelOf({ ...ticketOf(text("body", { ...settings, required })), mode, extendable: !isAppendOnly });
    };
    const folder = await appWith(t, of(false));
    const answers = { fill: [{ collection: ticket, field: app("fld_body"), value }] };
    const refused = {
      ok: false,
      problems: [
        {
          code: "migration.invalid_fill",
          message: `The field body of ticket cannot get this fill value. ${why}`,
          where: [{ file: "migrations/next.json", place: "ticket: fields: body: fill" }],
          fix: "Give a value that the field allows, or none.",
        },
      ],
    };
    const outcome = await planMigration(folder, of(true), {}, answers);
    if (why === undefined) {
      const migration = outcome.ok ? outcome.migration : undefined;
      const filled = migration?.changes.find(({ change }) => change === "require");
      assert.deepEqual([filled?.fill, filled?.runs], [value, ["expand", "contract"]]);
      assert.deepEqual(await finishMigration(folder, { slug }), done("20261222103100-step"));
      return;
    }
    assert.deepEqual(outcome, refused);
    // Written into the file by hand, it is refused too.
    await plan(folder, of(true));
    const next = JSON.parse(await nextOf(folder));
    next.changes.find(({ change }: ChangeRef) => change === "require").fill = value;
    await writeFile(join(folder, "migrations/next.json"), JSON.stringify(next));
    assert.deepEqual(await finishMigration(folder, { slug }), refused);
  });
}

test("rule 26: a fill value for a field that does not become required", async (t) => {
  const status: Field = {
    ...{ ...app("fld_status"), name: "status", type: "state", initial: app("st_open"), transitions: [] },
    states: [{ id: "st_open", name: "open", category: "active", effects: [] }],
  };
  const folder = await appWith(t, modelOf(ticketOf(text("subject", { required: true }))));
  const model = modelOf(ticketOf(text("subject"), status)); // The subject becomes optional.
  const fill = ["fld_subject", "fld_status", "fld_\n"].map((id) => ({
    collection: ticket,
    field: app(id),
    value: "x",
  }));
  const outcome = await planMigration(folder, model, {}, { fill });
  const no = "Only a field that becomes required takes one, and a state gets its first state by itself.";
  assert.deepEqual(!outcome.ok && outcome.problems.map(({ code, message }) => [code, message]), [
    ["migration.invalid_fill", `The field fld_subject of col_ticket takes no fill value. ${no}`],
    ["migration.invalid_fill", `The field fld_status of col_ticket takes no fill value. ${no}`],
    ["migration.invalid_fill", `The field "fld_\\n" of col_ticket takes no fill value. ${no}`],
  ]);

  await plan(folder, model);
  const next = JSON.parse(await nextOf(folder)); // The first state is in the file already.
  next.changes.find(({ change, to }: Change) => change === "require" && to === true).fill = "st_done";
  await writeFile(join(folder, "migrations/next.json"), JSON.stringify(next));
  assert.equal((await finishMigration(folder, { slug })).ok, false);
});

test("(S) no migration fills in what is given out only once, because all records without it would get the same", async (t) => {
  const event = collection(app("col_event"), "event", [text("title")]);
  const link = { type: "relation", target: app("col_event"), global: false, onDelete: "restrict", unique: false };
  const of = (settings: object, required: boolean): Model => {
    const fields = [
      text("event", link),
      text("seat", { ...settings, required }),
      text("note", { ...string, required }),
    ];
    const part = "type" in settings && settings.type === "period" ? "during" : "value";
    const takes = [{ id: "tak_seat", thing: app("fld_event"), [part]: app("fld_seat") }];
    // A time has to be required where it is taken, so the entry comes together with the rule.
    const isTaken = part === "value" || required;
    return modelOf(event, collection(app("col_place"), "place", fields, isTaken ? { takes } : {}));
  };
  const fillOf = (field: string, value: Json) => ({ collection: app("col_place"), field: app(field), value });
  const asEnum = { type: "enum", options: ["left", "right"], unique: false };
  const always = { start: "2026-01-01T00:00:00Z", end: null };
  for (const [settings, value] of [
    [string, "A12"],
    [asEnum, "left"],
    // Here it is the time for which each has the event.
    [{ type: "period" }, always],
  ] as const) {
    const folder = await appWith(t, of(settings, false));
    const fill = [fillOf("fld_seat", value), fillOf("fld_note", "none")];
    const outcome = await planMigration(folder, of(settings, true), {}, { fill });
    assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ message }) => message), [
      "The field seat of place cannot get this fill value. " +
        "It is given out only once, and all records without one would get the same.",
    ]);
    // Without a value, it is allowed: then each record has a seat already.
    await plan(folder, of(settings, true));
    t.mock.timers.reset();
  }
});
