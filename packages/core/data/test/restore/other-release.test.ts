// A record whose fields have come and gone since it was deleted. The migrations say what became of each.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "@unpublished/contracts";
import { storedCollections, storedNames, tablesOf } from "@unpublished/database";
import type { Field, HiddenField, Model } from "@unpublished/schema";
import { DataError } from "../../src/error.ts";
import { completed, knownFields, valuesIn } from "../../src/restore/other-release.ts";
import type { StoredPast } from "../../src/save/save.ts";
import { modelOf, text } from "../delete/support/models.ts";

type Change = StoredPast["finished"][number]["migration"]["changes"][number];
interface Release {
  readonly fields: readonly Field[];
  readonly hidden?: readonly Field[];
  /** By the ID of the field that became required. */
  readonly fill?: Readonly<Record<string, Json>>;
}
const ticket = { owner: "app", id: "col_ticket" };
const own = (name: string, more: object) => ({ ...text(name), ...more }) as Field;
const price = own("price", { type: "money" });
const nps = { ...own("nps", { type: "integer" }), owner: "survey" } as Field;

/** The last release is the one that restores. */
function restoring(...releases: readonly Release[]) {
  const finished = releases.map(({ fields, hidden = [], fill = {} }) => {
    const model: Model = modelOf({ ticket: [...fields] });
    const hiddenFields = hidden.map((field): HiddenField => ({ collection: ticket, field }));
    const changes = Object.entries(fill).map(([id, value]) => {
      const of = { collection: ticket, field: { owner: "app", id }, change: "require", to: true, fill: value };
      return of as unknown as Change;
    });
    return { migration: { model, hidden: [], hiddenFields, changes } };
  });
  const last = finished.at(-1)?.migration ?? assert.fail();
  const names = storedNames({ finished });
  const [now, all] = [last.model, { ...last.model, collections: storedCollections(last) }].map((model) => {
    const built = tablesOf("postgres", model, names);
    return built.ok ? built.tables : assert.fail(JSON.stringify(built.problems));
  });
  const [collection = assert.fail()] = last.model.collections;
  const known = knownFields({ tables: now ?? [], past: { finished, tables: all ?? [] } }, collection);
  return (values: Readonly<Record<string, Json>>, columns: Readonly<Record<string, Json>> | null = null) => {
    const read = valuesIn(known, { values: { createdBy: null, ...values }, columns });
    const hidden = Object.fromEntries(read.ofHidden.map(({ name, value }) => [name, value]));
    if (!read.isKnown) {
      return "of a newer release";
    }
    try {
      const { filled, given } = completed(known, read);
      return {
        record: Object.fromEntries(filled.map(({ name, value }) => [name, value])),
        given: given.map(({ field }) => field.name),
        ...(read.ofHidden.length > 0 && { hidden }),
      };
    } catch (error) {
      return error instanceof DataError ? [error.code, ...error.fields] : assert.fail(String(error));
    }
  };
}

const title = text("title");
const a = { "app.fld_title": "a" };

test("S-049.3: a field that came later gets what the other records got, and an empty one stays empty", () => {
  const late = (more: object, fill?: Json) =>
    restoring(
      { fields: [title] },
      { fields: [title, own("late", more)], ...(fill !== undefined && { fill: { fld_late: fill } }) },
    );
  const states = { type: "state", initial: { id: "st_new" }, states: [{ id: "st_new", name: "new" }] };
  for (const [more, fill, before, expected] of [
    [{}, undefined, {}, { record: { title: "a", late: null }, given: [] }],
    [{ default: "b" }, undefined, {}, { record: { title: "a", late: "b" }, given: ["late"] }],
    [{ default: "b" }, undefined, { "app.fld_late": null }, { record: { title: "a", late: null }, given: [] }],
    [{ default: "b" }, undefined, { "app.fld_late": "c" }, { record: { title: "a", late: "c" }, given: [] }],
    [{ required: true, default: "b" }, "f", {}, { record: { title: "a", late: "f" }, given: ["late"] }],
    // It was there and became required after the record was deleted.
    [{ required: true }, "f", { "app.fld_late": null }, { record: { title: "a", late: "f" }, given: ["late"] }],
    [{ required: true, default: "b" }, undefined, { "app.fld_late": null }, ["data.conflict", "late"]],
    [{ required: true }, undefined, {}, ["data.conflict", "late"]],
    [states, "st_new", {}, { record: { title: "a", late: "st_new" }, given: ["late"] }],
  ] as const) {
    assert.deepEqual(late(more, fill)({ ...a, ...before }), expected, JSON.stringify([more, fill, before]));
  }
});

test("S-049.3: a new field that a plugin added stays empty, as in every other record from before", () => {
  const score = { ...own("score", { type: "integer", default: 5 }), owner: "survey" } as Field;
  const added = restoring({ fields: [title] }, { fields: [title, score] });
  assert.deepEqual(added(a), { record: { title: "a", score: null }, given: [] });
});

test("(S) S-049.3: a removed value is left out, a hidden one is kept, and one of a newer release is refused", () => {
  const note = own("note", {});
  const [old, now, disabled] = [
    { fields: [title, note, price, nps] },
    { fields: [title] },
    { fields: [title], hidden: [nps] },
  ];
  const all = {
    ...a,
    "app.fld_note": "secret",
    "app.fld_price": { amount: "5.00", currency: "EUR" },
    "survey.fld_nps": 7,
  };
  const alone = { record: { title: "a" }, given: [] };
  assert.deepEqual(restoring(old, now)(all), alone);
  assert.deepEqual(restoring(old, disabled)(all), { ...alone, hidden: { nps: 7 } });
  // The plugin is back.
  const back = restoring(old, disabled, { fields: [title, nps] });
  assert.deepEqual(back({ ...a, "survey.fld_nps": 7 }), { record: { title: "a", nps: 7 }, given: [] });
  assert.equal(restoring(now)(all), "of a newer release");
  // Another field has the name of a removed one in the text of its ID only.
  const later = { fields: [title, own("notes", { id: "fld_notes" })] };
  assert.deepEqual(restoring(old, later)(all), { record: { title: "a", notes: null }, given: [] });
});

test("(S) S-049.3: what an older server left in columns goes to the field that has them, in its own form", () => {
  const renamed = { ...price, name: "cost" } as Field;
  const due = own("dueAt", { type: "datetime" });
  const more = { fields: [title, price, due] };
  const columns = { price_amount: "5.00", price_currency: "EUR", due_at: "2026-12-24T08:00:00.000" };
  const cost = { amount: "5.00", currency: "EUR" };
  const whole = { record: { title: "a", price: cost, dueAt: "2026-12-24T08:00:00.000Z" }, given: [] };
  assert.deepEqual(restoring({ fields: [title] }, more)(a, columns), whole);
  // The columns keep the first name of a field.
  assert.deepEqual(restoring(more, { fields: [title, renamed, due] })(a, columns), {
    ...{ record: { title: "a", cost, dueAt: "2026-12-24T08:00:00.000Z" }, given: [] },
  });
  assert.deepEqual(restoring(more, { fields: [title] })(a, columns), { record: { title: "a" }, given: [] });
  const hidden = restoring({ fields: [title, nps] }, { fields: [title], hidden: [nps] });
  assert.deepEqual(hidden(a, { nps: "7" }), { record: { title: "a" }, given: [], hidden: { nps: 7 } });
  assert.equal(restoring({ fields: [title] })(a, columns), "of a newer release");
});
