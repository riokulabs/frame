import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "@unpublished/contracts";
import type { Forms } from "../../src/connect/connect.ts";
import { type ColumnType, fromOther, toOther } from "../../src/transaction/values.ts";

type Form = keyof Forms;
const id = "0193f0a0-0000-7000-8000-000000000001";

test("RFC 16 rules 71 and 72: a value of an unknown column comes back in the form that a model gives it", () => {
  // What a driver gave, what stands in `others`, and the value for each form that this type of column can have.
  const expected: readonly (readonly [ColumnType, unknown, Json, readonly (readonly [Form, Json])[]])[] = [
    ["id", id, id, [["id", id]]],
    ["text", "", "", [["text", ""]]],
    [
      "bigint",
      "-9007199254740991",
      "-9007199254740991",
      [
        ["integer", -9007199254740991],
        ["bigint", "-9007199254740991"],
      ],
    ],
    // The driver of MariaDB gives a `bigint`.
    ["bigint", 9223372036854775807n, "9223372036854775807", [["bigint", "9223372036854775807"]]],
    ["decimal", "-12.50", "-12.50", [["decimal", "-12.50"]]],
    ["float", 0.30000000000000004, 0.30000000000000004, [["float", 0.30000000000000004]]],
    ["boolean", 0, false, [["boolean", false]]],
    ["date", "9999-12-31", "9999-12-31", [["date", "9999-12-31"]]],
    ["time", "23:59:59", "23:59:59", [["time", "23:59:59"]]],
    [
      "moment",
      "2026-12-22 10:00:00",
      "2026-12-22T10:00:00.000",
      [
        ["datetime", "2026-12-22T10:00:00.000Z"],
        ["localDatetime", "2026-12-22T10:00:00"],
      ],
    ],
    ["moment", "2026-12-22 10:00:00.12+00", "2026-12-22T10:00:00.120", [["datetime", "2026-12-22T10:00:00.120Z"]]],
    ["json", '{"a":[1,null]}', { a: [1, null] }, [["json", { a: [1, null] }]]],
    // The column is not empty: it holds the JSON value null.
    ["json", "null", null, [["json", null]]],
  ];
  for (const [type, given, other, forms] of expected) {
    assert.deepEqual(toOther(type, given), other, `${type} ${given}`);
    for (const [form, value] of forms) {
      assert.deepEqual(fromOther(form, other), value, `${type} as ${form}`);
    }
  }
});

test("RFC 16 rule 72: a value that does not fit is an error, and never a guess", () => {
  const refused: readonly (readonly [Form, Json])[] = [
    ["id", "0193F0A0-0000-7000-8000-000000000001"],
    ["id", "one"],
    ["text", 1],
    ["integer", "9007199254740992"],
    ["integer", 1],
    ["integer", "1.0"],
    ["bigint", 1],
    ["decimal", 12.5],
    ["float", "1"],
    ["boolean", 1],
    ["boolean", "true"],
    ["date", "2026-13-01"],
    ["time", "24:00:00"],
    ["datetime", "2026-12-22T10:00:00.000Z"],
    ["datetime", "2026-12-22 10:00:00.000"],
    ["datetime", "2026-12-22T10:00:00"],
    ["localDatetime", "2026-12-22T10:00:00.001"],
    // `others` has no empty value, so this one comes from somewhere else.
    ["text", null],
  ];
  for (const [form, value] of refused) {
    assert.throws(
      () => fromOther(form, value),
      { name: "DatabaseError", code: "database.failed" },
      `${form} ${JSON.stringify(value)}`,
    );
  }
});
