// What a booking takes, by its fields and its state.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "@unpublished/contracts";
import type { Collection, Field } from "@unpublished/schema";
import { takenBy, valuesIn } from "../../src/give-out/taken-by.ts";
import { collect } from "../../src/history/history.ts";
import { link, state, text } from "../delete/support/models.ts";

const ref = (id: string) => ({ owner: "app", id });
const payment = state("payment") as Extract<Field, { type: "state" }>;
const canceled = { id: "st_off", name: "off", category: "canceled", effects: [] } as const;
const fields = [
  ...[link("tent", "tent", "restrict"), link("helper", "tent", "unlink"), text("note")],
  { ...text("period"), type: "period" } as unknown as Field,
  { ...text("chairs"), type: "integer" } as unknown as Field,
  text("seat"),
  { ...text("row"), type: "enum", options: ["vip", "VIP"] } as unknown as Field,
  ...[state("status"), { ...payment, states: [...payment.states, canceled] }],
];
const tent = { id: "tak_tent", thing: ref("fld_tent"), during: ref("fld_period") };
const booking = (...takes: NonNullable<Collection["takes"]>): Collection => ({
  ...{ ...ref("col_booking"), name: "booking", plural: "bookings", scope: "workspace", mode: "normal" },
  ...{ extendable: true, fields, indexes: [], pointedAtBy: [], takes },
});
const [start, end] = ["2026-08-07T10:00:00.000Z", "2026-08-09T10:00:00.000Z"];
const usual = { tent: "t1", period: { start, end }, status: "st_open", payment: "st_open" };
const taken = (collection: Collection, values: Readonly<Record<string, unknown>>) =>
  takenBy(
    collection,
    fields.map((field) => ({ field, value: values[field.name] ?? null })),
  );

test("a booking takes its tent until its end, and for the minutes that follow", () => {
  const whole = { entry: "tak_tent", thing: "t1", countsWith: "thing", amount: 1, startsAt: start };
  assert.deepEqual(taken(booking(tent), usual), [{ ...whole, endsAt: end }]);
  const cleaned = booking({ ...tent, after: 120 });
  assert.deepEqual(taken(cleaned, usual), [{ ...whole, endsAt: "2026-08-09T12:00:00.000Z" }]);
  assert.deepEqual(taken(cleaned, { ...usual, period: { start, end: null } }), [whole]);
  // Without `during`, it is taken from ever and for ever.
  assert.deepEqual(taken(booking({ id: "tak_ever", thing: ref("fld_tent") }), usual), [
    { entry: "tak_ever", thing: "t1", countsWith: "thing", amount: 1 },
  ]);
  // No field can have a moment behind the last one, so there it has no end.
  const late = (minute: string) => ({ ...usual, period: { start, end: `9999-12-31T21:${minute}:59.999Z` } });
  assert.deepEqual(taken(cleaned, late("59")), [{ ...whole, endsAt: "9999-12-31T23:59:59.999Z" }]);
  assert.deepEqual(taken(booking({ ...tent, after: 121 }), late("59")), [whole]);
});

test("a canceled booking, and one without a tent or a period, takes nothing, and two entries take two things", () => {
  const one = booking(tent);
  assert.deepEqual(taken(one, { ...usual, payment: "st_off" }), []);
  assert.deepEqual(taken(one, { ...usual, status: "st_shut" }).length, 1);
  assert.deepEqual(taken(one, { ...usual, tent: null }), []);
  assert.deepEqual(taken(one, { ...usual, period: null }), []);
  assert.deepEqual(taken(booking(), usual), []);
  const both = booking(tent, { ...tent, id: "tak_helper", thing: ref("fld_helper") });
  assert.deepEqual(
    taken(both, { ...usual, helper: "t2" }).map(({ entry, thing }) => [entry, thing]),
    [
      ["tak_tent", "t1"],
      ["tak_helper", "t2"],
    ],
  );
  assert.deepEqual(taken(both, usual).length, 1);
});

test("a booking takes so many of what there are several of, or one if it does not say how many", () => {
  const chairs = { id: "tak_chair", thing: ref("fld_tent"), of: ref("fld_size"), amount: ref("fld_chairs") };
  const tables = { id: "tak_table", thing: ref("fld_tent"), of: ref("fld_tables") };
  assert.deepEqual(taken(booking(chairs, tables), { ...usual, chairs: 3 }), [
    { entry: "tak_chair", thing: "t1", countsWith: "app.fld_size", amount: 3 },
    { entry: "tak_table", thing: "t1", countsWith: "app.fld_tables", amount: 1 },
  ]);
});

test("two spellings of a seat are one, two options of an enum are two, and each entry gives out its own", () => {
  const seat = { id: "tak_seat", thing: ref("fld_tent"), value: ref("fld_seat") };
  const whole = { entry: "tak_seat", thing: "t1", countsWith: "app.tak_seat", amount: 1, value: "a12" };
  for (const spelling of ["A12", "a12", "\u00c112", "A\u030112"]) {
    assert.deepEqual(taken(booking(seat), { ...usual, seat: spelling }), [whole], spelling);
  }
  assert.deepEqual(taken(booking(seat), { ...usual, seat: null }), []);
  const row = { ...seat, id: "tak_row", value: ref("fld_row") };
  for (const option of ["vip", "VIP"]) {
    assert.deepEqual(taken(booking(row), { ...usual, row: option }), [
      { ...whole, entry: "tak_row", countsWith: "app.tak_row", value: option },
    ]);
  }
  const both = taken(booking(seat, { ...seat, id: "tak_meal" }), { ...usual, seat: "A12" });
  assert.deepEqual(both, [whole, { ...whole, entry: "tak_meal", countsWith: "app.tak_meal" }]);
});

test("the changes of a new record, laid over each other, say what stands in its row, for 500 random lists", () => {
  let last = 11;
  const next = (below: number) => {
    last = (last * 48_271) % 2_147_483_647;
    return last % below;
  };
  const collection = booking(
    { ...tent, amount: ref("fld_chairs"), of: ref("fld_size") },
    { ...tent, id: "tak_seat", value: ref("fld_seat") },
  );
  const of = { ...collection, mode: "normal" } as const;
  const choices: Readonly<Record<string, readonly Json[]>> = {
    ...{ tent: ["t1", "t2", null], period: [{ start, end }, { start: end, end: null }, null], chairs: [1, 2, null] },
    ...{ seat: ["A1", "\u00c11", null], status: ["st_open", "st_shut"], payment: ["st_open", "st_off"] },
  };
  const known = Object.keys(choices).map((name) => ({ name, field: ref(`fld_${name}`) }));
  const anyOf = (name: string) => choices[name]?.[next(choices[name]?.length ?? 1)] ?? null;
  let changed = 0;
  for (let round = 0; round < 500; round += 1) {
    const history = collect();
    // Two records whose changes are mixed, by up to three parts of one action.
    const rows = ["r1", "r2"].map((id) => ({ id, values: new Map(known.map(({ name }) => [name, anyOf(name)])) }));
    let part = 0;
    for (const { id, values } of rows) {
      const fields = known.map(({ name, field }) => ({ field, old: null, now: values.get(name) ?? null }));
      history.add({ collection: of, id, kind: "create", version: 1, part, fields });
    }
    for (let count = next(6); count > 0; count -= 1) {
      part = Math.min(2, part + next(2));
      const { id, values } = rows[next(2)] ?? { id: "", values: new Map() };
      const fields = known
        .filter(() => next(3) === 0)
        .map(({ name, field }) => {
          const [old, now] = [values.get(name) ?? null, anyOf(name)];
          values.set(name, now);
          return { field, old, now };
        });
      history.add({ collection: of, id, kind: "update", version: 2, part, fields });
      changed += 1;
    }
    for (const { id, values } of rows) {
      const runs = history.runs().filter((run) => run.id === id);
      const expected = taken(collection, Object.fromEntries(values));
      assert.deepEqual(takenBy(collection, valuesIn(collection, runs)), expected, JSON.stringify(runs));
    }
  }
  assert.ok(changed > 1_000, "too few changes to show anything");
});
