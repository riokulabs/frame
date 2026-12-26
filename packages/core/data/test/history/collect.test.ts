import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "@unpublished/contracts";
import { collect, type RecordChange } from "../../src/history/history.ts";

const collection = { owner: "app", id: "col_ticket", mode: "normal" } as const;
const field = (id: string) => ({ owner: "app", id });

/** A change of the ticket `t` by the part `part`, with the old and the new value of each field. */
const change = (part: number, version: number, values: Record<string, readonly [Json, Json]>, id = "t") => ({
  ...({ collection, id, kind: "update", version, part } satisfies Partial<RecordChange>),
  fields: Object.entries(values).map(([name, [old, now]]) => ({ field: field(name), old, now })),
});

function runsOf(...changes: readonly RecordChange[]) {
  const history = collect();
  changes.forEach(history.add);
  return history.runs().map(({ id, kind, version, part, fields }) => ({
    ...{ id, kind, version, part },
    fields: Object.fromEntries(fields.map(({ field: of, old, now }) => [of.id, [old, now]])),
  }));
}

test("RFC 24 rule 35: the changes of one part are one entry, until another part changes the same record", () => {
  const update = { id: "t", kind: "update" };
  assert.deepEqual(
    runsOf(
      change(0, 2, { priority: ["low", "normal"], team: [null, "a"] }),
      change(1, 2, { team: ["x", "y"] }, "other"),
      change(0, 3, { priority: ["normal", "high"], subject: ["a", "b"] }),
      change(1, 4, { priority: ["high", "low"] }),
      change(0, 5, { priority: ["low", "high"] }),
    ),
    [
      { ...update, version: 3, part: 0, fields: { priority: ["low", "high"], team: [null, "a"], subject: ["a", "b"] } },
      { ...update, id: "other", version: 2, part: 1, fields: { team: ["x", "y"] } },
      { ...update, version: 4, part: 1, fields: { priority: ["high", "low"] } },
      { ...update, version: 5, part: 0, fields: { priority: ["low", "high"] } },
    ],
  );
});

test("RFC 24 rule 36: what is as before in the end is left out, and the order of names in a value is no change", () => {
  const [low, high] = [
    { amount: "1.0000", currency: "EUR" },
    { currency: "EUR", amount: "1.0000" },
  ];
  assert.deepEqual(
    runsOf(change(0, 2, { priority: ["low", "high"], fee: [low, high] }), change(0, 3, { priority: ["high", "low"] })),
    [{ id: "t", kind: "update", version: 3, part: 0, fields: {} }],
  );
});

test("RFC 24 rules 16 and 36: a field that somebody may not read stays, also with the same value", () => {
  const hidden = change(0, 2, { salary: [5, 5] });
  const counting = { ...hidden, fields: hidden.fields.map((one) => ({ ...one, counts: true })) };
  const expected = [{ id: "t", kind: "update", version: 3, part: 0, fields: { salary: [5, 5] } }];
  assert.deepEqual(runsOf(counting, change(0, 3, { salary: [5, 5] })), expected);
  assert.deepEqual(runsOf(change(0, 2, { salary: [5, 5] }), { ...counting, version: 3 }), expected);
});

test("RFC 24 rules 35 and 37: a new record that the same part changes is still a new one, with the last values", () => {
  const made: RecordChange = { ...change(0, 1, { priority: [null, "low"], team: [null, null] }), kind: "create" };
  assert.deepEqual(runsOf(made, change(0, 2, { priority: ["low", "high"], team: [null, "a"] })), [
    { id: "t", kind: "create", version: 2, part: 0, fields: { priority: [null, "high"], team: [null, "a"] } },
  ]);
});

test("RFC 25 rule 19: a deletion is an entry of its own, also after a change by the same part", () => {
  const deleted: RecordChange = { ...change(0, 3, {}), kind: "delete" };
  assert.deepEqual(runsOf(change(0, 2, { priority: ["low", "high"] }), deleted), [
    { id: "t", kind: "update", version: 2, part: 0, fields: { priority: ["low", "high"] } },
    { id: "t", kind: "delete", version: 3, part: 0, fields: {} },
  ]);
});

test("a record that only got its link back is marked as that, until anything else changes it in the same action", () => {
  const back = (part: number) => ({ ...change(part, 2, { tent: [null, "lodge"] }), isLinkedAgain: true }) as const;
  const moved = (part: number) => change(part, 3, { period: ["sunday", "monday"] });
  const marksOf = (...changes: readonly RecordChange[]) => {
    const history = collect();
    changes.forEach(history.add);
    return history.runs().map(({ isLinkedAgain = false }) => isLinkedAgain);
  };
  assert.deepEqual(marksOf(back(0)), [true]);
  assert.deepEqual(marksOf(back(0), moved(0)), [false]);
  assert.deepEqual(marksOf(moved(0), back(0)), [false]);
  assert.deepEqual(marksOf(back(0), moved(1)), [true, false]);
});
