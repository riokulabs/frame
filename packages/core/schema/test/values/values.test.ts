import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { inspect, isDeepStrictEqual } from "node:util";
import { checkValue, type ValueShape } from "@unpublished/schema";

type Case = [shape: ValueShape, good: unknown[], bad: [value: unknown, ...faults: string[]][]];

const same = (values: unknown[], fault: string): [unknown, string][] => values.map((value) => [value, fault]);
const nameOf = (type: string, value: unknown) => `${type}: ${inspect(value)}`.slice(0, 100);
// A long text is never handed to deepEqual: showing the difference would take minutes.
const check = (cases: Case[]) => {
  for (const [shape, good, bad] of cases) {
    for (const value of good) {
      const outcome = checkValue(shape, value);
      assert.ok(outcome.ok, nameOf(shape.type, value));
      assert.ok(isDeepStrictEqual(outcome.value, value), nameOf(shape.type, value));
    }
    for (const [value, ...faults] of bad) {
      const outcome = checkValue(shape, value);
      assert.ok(!outcome.ok, nameOf(shape.type, value));
      assert.deepEqual(outcome.faults, faults, nameOf(shape.type, value));
    }
  }
};

const accent = "e\u0301";
const marks = (count: number) => `a${"\u0301".repeat(count)}`;
const text = "a text";
const noZero = "a text without the character U+0000";
const whole = "a text without half of a surrogate pair";
const fewMarks = "a text with at most 30 combining marks in a row";

test("RFC 14 rules 45 and 62: texts", () => {
  const any: [unknown, string][] = [
    ...same([5, null, undefined, ["a"], Object("a")], text),
    ["a\u0000", noZero],
    ["a\ud83d", whole],
    ["\udc00a", whole],
    [marks(31), fewMarks],
    // Marks beyond U+FFFF, of which neither half counts as one.
    [`a${"\u{1d165}".repeat(31)}`, fewMarks],
  ];
  const million = "a".repeat(1_000_000);
  check([
    [{ type: "string", max: 1 }, ["", "a", "é", accent, "😀"], same(["ab", "😀😀"], "a text of at most 1 character")],
    [
      { type: "string", max: 200 },
      [marks(30), `a${"\u{1d165}".repeat(30)}`, "a".repeat(200)],
      [...any, ["a".repeat(201), "a text of at most 200 characters"]],
    ],
    [
      { type: "text" },
      ["", marks(30), million, "é".repeat(500_000), accent.repeat(400_000), "😀".repeat(250_000), "अ".repeat(333_333)],
      [
        ...any,
        ...same(
          [`${million}a`, `a${"é".repeat(500_000)}`, `a${"😀".repeat(250_000)}`, `aa${"अ".repeat(333_333)}`],
          "a text of at most 1000000 bytes",
        ),
      ],
    ],
    [
      { type: "enum", options: ["low", "é", "007"] },
      ["low", "é", "007"],
      same(["Low", "low ", accent, "", 7, null, ["low"]], "one of the options"),
    ],
    [
      { type: "id" },
      ["0190a5c4-7b1e-7000-8000-0123456789ab", "0190a5c4-7b1e-7fff-bfff-0123456789ab"],
      same(
        [
          ...["0190A5C4-7B1E-7000-8000-0123456789AB", "0190a5c47b1e700080000123456789ab", "", 5, null],
          ...["0190a5c4-7b1e-7000-8000-0123456789a", "0190a5c4-7b1e-7000-8000-0123456789ab\n"],
          "{0190a5c4-7b1e-7000-8000-0123456789ab}",
          ...[randomUUID(), "00000000-0000-0000-0000-000000000000"], // Version 4, new in each run, and zeros only.
          ...["0190a5c4-7b1e-7000-7000-0123456789ab", "0190a5c4-7b1e-7000-c000-0123456789ab"],
        ],
        "an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between",
      ),
    ],
  ]);
});

test("RFC 14 rule 45: numbers, and texts that hold one", () => {
  const safe = Number.MAX_SAFE_INTEGER;
  check([
    [{ type: "integer" }, [0, -0, safe, -safe], same([safe + 1, 0.5, Number.NaN, "5", 5n, null], "a whole number")],
    [{ type: "integer", min: 0, max: 5 }, [0, -0, 5], same([-1, 6], "a whole number from 0 to 5")],
    [{ type: "integer", min: 2 }, [2, safe], same([1], "a whole number from 2")],
    [{ type: "integer", max: -2 }, [-2, -safe], same([-1], "a whole number up to -2")],
    [
      { type: "float" },
      [0, -0, 0.1, 1e308, 5e-324],
      same([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "0.1", null], "a finite number"),
    ],
    [{ type: "boolean" }, [true, false], same(["true", 0, 1, null, Object(true)], "true or false")],
    [
      { type: "bigint" },
      ["0", "7", "-7", "9223372036854775807", "-9223372036854775808"],
      same(
        ["9223372036854775808", "-9223372036854775809", "-0", "007", "+7", "7.0", "", "7\n", " 7", "1e3", 7, 7n],
        "a text with a whole number from -9223372036854775808 to 9223372036854775807",
      ),
    ],
    [
      { type: "decimal", precision: 4, scale: 2 },
      ["0", "0.0", "0.5", "-0.5", "-0.01", "99.99", "-99.99", "7.10"],
      same(
        ["100", "0.123", "-0", "-0.0", "-0.00", "007", "00.5", "1.", ".5", "+1", "1,5", "1e1", "", "1.5\n", 1.5, null],
        "a text with a decimal number: at most 2 digits before the point and 2 after it",
      ),
    ],
    [
      { type: "decimal", precision: 2, scale: 2 },
      ["0.5", "0.99", "0"],
      same(["1", "1.5"], "a text with a decimal number: at most 0 digits before the point and 2 after it"),
    ],
    [
      { type: "decimal", precision: 3, scale: 0 },
      ["999", "0"],
      same(["1000", "1.0", "1."], "a text with a decimal number: at most 3 digits before the point and 0 after it"),
    ],
  ]);
});

const date = "a day that exists, as YYYY-MM-DD, from the year 1000 to 9999";
const time = "a time, as HH:MM:SS, up to 23:59:59";
const datetime = "a day that exists and a time in UTC, as YYYY-MM-DDTHH:MM:SSZ, with at most 3 digits after a point";
const local = "local: a day that exists and a time, as YYYY-MM-DDTHH:MM:SS, from 1000-01-02 to 9999-12-30";
const zone = "zone: the name of a time zone, such as Europe/Berlin";

test("RFC 14 rule 45: days and times", () => {
  check([
    [
      { type: "date" },
      ["2026-12-31", "2024-02-29", "2000-02-29", "1000-01-01", "9999-12-31"],
      same(
        [
          ...["2026-02-30", "2026-02-29", "1900-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-01-00"],
          ...[
            "0999-12-31",
            "10000-01-01",
            "2026-1-1",
            "2026-12-31\n",
            "2026-12-31T00:00:00Z",
            "",
            5,
            null,
            new Date(0),
          ],
        ],
        date,
      ),
    ],
    [
      { type: "time" },
      ["00:00:00", "23:59:59"],
      same(["24:00:00", "23:60:00", "23:59:60", "9:00:00", "09:00", "09:00:00.5", "09:00:00Z", "", 9], time),
    ],
    [
      { type: "datetime" },
      ["2026-12-22T09:00:00Z", "2026-12-22T23:59:59.5Z", "2026-12-22T09:00:00.123Z"],
      same(
        [
          ...["2026-02-30T09:00:00Z", "2026-12-22T24:00:00Z", "2026-12-22T09:00:00", "2026-12-22T09:00:00+00:00"],
          ...["2026-12-22 09:00:00Z", "2026-12-22T09:00:00.Z", "2026-12-22T09:00:00.1234Z", "2026-12-22t09:00:00z", ""],
        ],
        datetime,
      ),
    ],
    [
      { type: "zonedDatetime" },
      [
        ...["Europe/Berlin", "europe/berlin", "UTC", "America/Argentina/Buenos_Aires", "Etc/GMT+1"].map((name) => ({
          local: "2026-03-29T02:30:00",
          zone: name,
        })),
      ],
      [
        ...["+02:00", "Mars/Base", "", " UTC", 5, null].map((name): [unknown, string] => [
          { local: "2026-03-29T02:30:00", zone: name },
          zone,
        ]),
        ...["2026-03-29T02:30:00Z", "2026-02-30T02:30:00", "2026-03-29T02:30:00.5"].map((at): [unknown, string] => [
          { local: at, zone: "UTC" },
          local,
        ]),
        [{}, local, zone],
      ],
    ],
  ]);
});

const amount = "amount: a text with a decimal number: at most 15 digits before the point and 4 after it";
const currency = "currency: three letters from A to Z";
const later = "end: null, or later than start";

test("RFC 14 rules 45 and 46: values with parts, one fault for each part", () => {
  const at = "2026-12-22T09:00:00Z";
  const money = { amount: "10.00", currency: "EUR" };
  const onlyMoney = "an object with amount and currency";
  const getter = Object.defineProperty({ currency: "EUR" }, "amount", { enumerable: true, get: () => "1" });
  check([
    [
      { type: "money" },
      [money, { amount: "-999999999999999.9999", currency: "XXX" }],
      [
        [{ amount: 10, currency: "eur" }, amount, currency],
        [{ amount: "1000000000000000", currency: "EURO" }, amount, currency],
        [{ amount: "10.00", currency: undefined }, currency],
        [Object.create(money), onlyMoney],
        ...same([null, "10 EUR", [], new Date(0), getter], onlyMoney),
        [{ ...money, note: "x", other: 1 }, "no other parts than amount and currency"],
        [{ currency: "EUR", secret: 1 }, amount, "no other parts than amount and currency"],
        [JSON.parse('{"amount":"1","currency":"EUR","__proto__":1}'), "no other parts than amount and currency"],
      ],
    ],
    [
      { type: "period" },
      [
        { start: at, end: null },
        { start: at, end: "2026-12-22T09:00:00.001Z" },
        { start: "2026-12-22T09:00:00.5Z", end: "2026-12-22T09:00:00.51Z" },
      ],
      [
        [{ start: at }, later],
        [{ start: null, end: null }, `start: ${datetime}`],
        [{ start: at, end: at }, later],
        // The same moment, and an earlier one that would come later as a text.
        [{ start: "2026-12-22T09:00:00.5Z", end: "2026-12-22T09:00:00.500Z" }, later],
        [{ start: "2026-12-22T09:00:00.1Z", end: at }, later],
        [{ start: "x", end: "y" }, `start: ${datetime}`, `end: null, or ${datetime}`],
        [{ start: "x", end: "1999-01-01T00:00:00Z" }, `start: ${datetime}`],
      ],
    ],
  ]);
  assert.deepEqual(checkValue({ type: "money" }, { ...money, note: undefined }), { ok: true, value: money });
});

test("RFC 14 rule 44: the value given back is a copy, and unchanged", () => {
  const value = { currency: "EUR", amount: "1" };
  const outcome = checkValue({ type: "money" }, value);
  assert.ok(outcome.ok);
  assert.notEqual(outcome.value, value);
  value.amount = "2";
  assert.deepEqual(outcome.value, { amount: "1", currency: "EUR" });
  assert.deepEqual(checkValue({ type: "string", max: 1 }, accent), { ok: true, value: accent });
});

test("a shape without a setting that its type needs is a mistake of the caller", () => {
  for (const type of ["string", "decimal", "enum"] as const) {
    assert.throws(() => checkValue({ type }, "1"), TypeError);
  }
});

const types: ValueShape[] = [
  ...(["text", "integer", "float", "bigint", "boolean", "date", "time", "datetime", "id"] as const).map((type) => ({
    type,
  })),
  ...[{ type: "string", max: 512 } as const, { type: "enum", options: ["low"] } as const],
  { type: "decimal", precision: 38, scale: 10 },
];
const withParts = (value: unknown): [ValueShape, unknown][] => [
  [{ type: "money" }, { amount: value, currency: value }],
  [{ type: "zonedDatetime" }, { local: value, zone: value }],
  [{ type: "period" }, { start: value, end: value }],
];

test("RFC 14 rule 62: no text of 1 MB holds up the check, whatever its type", () => {
  const slowest = `a${"\u0301".repeat(15)}${"\u0316".repeat(15)}`.repeat(16_393);
  const long = [slowest, marks(500_000), "\u0316\u0301".repeat(250_000), "1".repeat(1_000_000), "a/".repeat(500_000)];
  for (const value of long) {
    for (const [shape, given] of [...types.map((type): [ValueShape, unknown] => [type, value]), ...withParts(value)]) {
      const begin = performance.now();
      checkValue(shape, given);
      assert.ok(performance.now() - begin < 10_000, shape.type);
    }
  }
  assert.equal(checkValue({ type: "text" }, slowest).ok, true);
  const parts = Object.fromEntries(Array.from({ length: 200_000 }, (_, index) => [`p${index}`, 1]));
  const outcome = checkValue({ type: "money" }, { amount: "1", currency: "EUR", ...parts });
  assert.ok(!outcome.ok);
  assert.deepEqual(outcome.faults, ["no other parts than amount and currency"]);
});

test("RFC 14: a refused value stands in no fault, and neither does the name of a part", () => {
  const secret = "Secret/Word";
  const all: [ValueShape, unknown][] = [
    ...types.map((type): [ValueShape, unknown] => [type, `${secret}\u0000`]),
    ...withParts(secret),
    ...withParts(`${secret}${"x".repeat(1_000_000)}`),
    [{ type: "money" }, { [secret]: secret }],
  ];
  for (const [shape, value] of all) {
    const outcome = checkValue(shape, value);
    assert.ok(!outcome.ok, shape.type);
    assert.doesNotMatch(outcome.faults.join(), /secret/i);
  }
});
