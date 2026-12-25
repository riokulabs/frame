// How the answer of a server becomes rows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { rowsOf, type Shape } from "../../src/transaction/rows.ts";

const answer = (...rows: Record<string, unknown>[]) => ({
  rows,
  columns: Object.keys(rows[0] ?? {}),
  types: [],
  count: rows.length,
});

test("each form reads a value, an empty one and those at its edges, in the order of the shape", () => {
  const shape = {
    ...{ whole: "bigint", exact: "decimal", part: "float", word: "text", yes: "boolean", count: "integer" },
    ...{ day: "date", clock: "time", moment: "datetime", local: "localDatetime", list: "json" },
  } as const satisfies Shape;
  const given = {
    ...{ list: "[1,null]", local: "2026-01-01 09:00:00", moment: "2026-01-01 09:00:00.12", clock: "23:59:59" },
    ...{ day: "2026-12-31", count: "9007199254740991", yes: 1, word: "", part: -0 },
    ...{ exact: "-1250.00", whole: "9223372036854775807" },
  };
  const none = Object.fromEntries(Object.keys(given).map((name) => [name, null]));
  const rows = rowsOf(answer(given, none, given), shape);
  const text =
    '{"whole":"9223372036854775807","exact":"-1250.00","part":0,"word":"","yes":true,"count":9007199254740991,' +
    '"day":"2026-12-31","clock":"23:59:59","moment":"2026-01-01T09:00:00.120Z","local":"2026-01-01T09:00:00","list":[1,null]}';
  const empty =
    '{"whole":null,"exact":null,"part":null,"word":null,"yes":null,"count":null,' +
    '"day":null,"clock":null,"moment":null,"local":null,"list":null}';
  assert.deepEqual(
    rows.map((row) => JSON.stringify(row)),
    [text, empty, text],
  );
  assert.ok(Object.is(rows[0]?.part, -0));
});

test("the columns are compared with the shape for each answer, also after one that was right", () => {
  const shape = { id: "text", name: "text" } as const;
  const good = answer({ id: "1", name: "a" });
  const wrong: [given: Parameters<typeof rowsOf>[0], message: RegExp][] = [
    [answer({ id: "1", name: "a", more: "b" }), /The column "more" has no form/u],
    [{ ...good, columns: ["id", "name", "name"] }, /The column "name" comes twice/u],
    [answer({ id: "1" }), /The form "name" has no column/u],
  ];
  for (const [given, message] of wrong) {
    assert.deepEqual(rowsOf(good, shape), [{ id: "1", name: "a" }]);
    assert.throws(() => rowsOf(given, shape), message);
  }
});
