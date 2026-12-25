// How the rows of an answer become records.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "@unpublished/schema";
import { pageOf } from "../../src/find/page.ts";

type Wanted = Parameters<typeof pageOf>[0][number];
const fieldOf = (type: string, more: object = {}) => ({ type, ...more }) as unknown as Field;
const always = { needs: [] };
const texts = (wanted: readonly Wanted[], rows: Parameters<typeof pageOf>[1]) =>
  pageOf(wanted, rows, rows.length).records.map((record) => JSON.stringify(record));

test("(S) who may see a field, and the target of a relation, is asked in each row and for each question", () => {
  const relation = { name: "customer", field: fieldOf("relation"), columns: ["c1"], target: "target0", ...always };
  // Two bearers: one of the grants of each has to fit.
  const price = {
    name: "price",
    field: fieldOf("integer"),
    columns: ["c0"],
    needs: [["grant0", "grant1"], ["grant2"]],
  };
  const row = (id: string, [grant0, grant1, grant2, target0]: readonly (boolean | null)[]) => ({
    ...{ id, version: 1, c0: 7, c1: "x", grant0: grant0 ?? null, grant1: grant1 ?? null },
    ...{ grant2: grant2 ?? null, target0: target0 ?? null },
  });
  const rows = [
    row("a", [false, true, true, true]),
    row("b", [true, true, false, false]),
    row("c", [null, null, true, null]),
    row("d", [true, false, true, true]),
  ];
  const seen = [
    '{"id":"a","version":1,"price":7,"customer":"x"}',
    '{"id":"b","version":1,"customer":{"unavailable":true},"restricted":["price"]}',
    '{"id":"c","version":1,"customer":{"unavailable":true},"restricted":["price"]}',
    '{"id":"d","version":1,"price":7,"customer":"x"}',
  ];
  assert.deepEqual(texts([price, relation], rows), seen);
  // Somebody else asks the same, and no grant could ever show them the price.
  const never = { ...price, columns: [], needs: [[]] };
  assert.deepEqual(texts([never, relation], rows.slice(0, 1)), [
    '{"id":"a","version":1,"customer":"x","restricted":["price"]}',
  ]);
  assert.deepEqual(texts([price, relation], rows), seen);
});

test("fields with several columns, states and empty values keep their form, and each question has its own names", () => {
  const states = (name: string) => fieldOf("state", { states: [{ id: "s1", name }] });
  const wanted = (name: string, state: string): Wanted[] => [
    { name, field: fieldOf("money"), columns: ["c0", "c1"], ...always },
    { name: "span", field: fieldOf("period"), columns: ["c2", "c3"], ...always },
    { name: "call", field: fieldOf("zonedDatetime"), columns: ["c4", "c5"], ...always },
    { name: "status", field: states(state), columns: ["c6"], ...always },
    { name: "createdAt", columns: ["c7"], ...always },
  ];
  const full = {
    ...{ id: "a", version: 1, c0: "1250.00", c1: "EUR", c2: "2026-01-01", c3: null, c4: "2026-01-01T09:00:00" },
    ...{ c5: "Europe/Berlin", c6: "s1", c7: "2026-01-01T00:00:00.000Z" },
  };
  const empty = {
    id: "b",
    version: 2,
    c0: null,
    c1: null,
    c2: null,
    c3: null,
    c4: null,
    c5: null,
    c6: "newer",
    c7: null,
  };
  const expected = (name: string, state: string) => [
    `{"id":"a","version":1,"${name}":{"amount":"1250.00","currency":"EUR"},"span":{"start":"2026-01-01","end":null},` +
      `"call":{"local":"2026-01-01T09:00:00","zone":"Europe/Berlin"},"status":"${state}","createdAt":"2026-01-01T00:00:00.000Z"}`,
    `{"id":"b","version":2,"${name}":null,"span":null,"call":null,"status":"newer","createdAt":null}`,
  ];
  for (const [name, state] of [
    ["price", "open"],
    ["cost", "waiting"],
    ["price", "open"],
  ] as const) {
    assert.deepEqual(texts(wanted(name, state), [full, empty]), expected(name, state));
  }
});
