// The values to try each type of a field with (RFC 33 rule 24 and the table of rule 32, S-053.2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue, type Field, type ValueShape } from "@unpublished/schema";
import { rareValues } from "../../src/inputs/rare-values.ts";
import { validValues, withoutValues } from "../../src/inputs/values.ts";

const records = ["019b0000-0000-7000-8000-000000000001", "019b0000-0000-7000-8000-000000000002"] as const;
const base = { id: "fld_x", owner: "app", name: "x", required: true, unique: false };
type Shape = Parameters<typeof validValues>[0];
const rare = (shape: Shape) => rareValues({ ...base, ...shape } as Field, records);
const refusedOf = (shape: ValueShape, values: readonly unknown[]) =>
  values.filter((value) => !checkValue(shape, value).ok);
const options = Array.from({ length: 21 }, (_, at) => `option ${at}`);

/** Each type with its widest settings, and two valid values in which nothing is the same. */
const widest: readonly Shape[] = [
  { type: "string", max: 512 },
  { type: "text" },
  { type: "integer" },
  { type: "float" },
  { type: "bigint" },
  { type: "decimal", precision: 38, scale: 10 },
  { type: "boolean" },
  { type: "enum", options },
  { type: "date" },
  { type: "time" },
  { type: "datetime" },
  { type: "zonedDatetime" },
  { type: "period" },
  { type: "money" },
];

test("S-053.2: each rare value of each type has the form of the type", () => {
  for (const shape of widest) {
    assert.ok(rare(shape).length > 1, shape.type);
    assert.deepEqual(refusedOf(shape, rare(shape)), [], shape.type);
  }
});

/** What the table names and these settings refuse. */
const narrow: readonly (readonly [Shape, refused: readonly unknown[]])[] = [
  [{ type: "string", max: 1 }, ["ss", "a ", " a", "a\t", "\ta"]],
  [{ type: "integer", min: 5, max: 9 }, [0, -0, 1, -1]],
  [{ type: "decimal", precision: 38, scale: 0 }, []],
  [{ type: "decimal", precision: 1, scale: 0 }, []],
  [{ type: "decimal", precision: 38, scale: 38 }, ["1", "-1"]],
  [{ type: "enum", options: ["only"] }, []],
];
test("S-053.2: with narrow settings, only what the table wants all the same is refused", () => {
  for (const [shape, refused] of narrow) {
    assert.deepEqual(refusedOf(shape, rare(shape)), refused, JSON.stringify(shape));
  }
});

test("S-053.2: the texts of the table, and one of the greatest length in characters and in bytes", () => {
  const texts = [
    ...["", "a", "A", "\u00e1", "a\u0301", "\u00e4", "z", "ss", "\u00df", "i", "I", "\u0131", "\u0130"],
    ...["a ", " a", "a\t", "\ta", "%", "_", "\\", "'", "\ufffd", "\u{1f600}"],
  ];
  const ofString = rare({ type: "string", max: 3 });
  assert.deepEqual(ofString, [...texts, "\u{1f600}\u{1f600}\u{1f600}"]);
  const ofText = rare({ type: "text" });
  assert.deepEqual(ofText.slice(0, -1), texts);
  assert.equal(Buffer.byteLength(String(ofText.at(-1))), 1_000_000);
});

test("S-053.2: the numbers of the table, from the smallest to the largest that the field permits", () => {
  assert.deepEqual(rare({ type: "integer", min: -7, max: 9 }), [0, -0, 1, -1, -7, 9]);
  assert.deepEqual(rare({ type: "integer" }).slice(-2), [-9007199254740991, 9007199254740991]);
  assert.deepEqual(rare({ type: "bigint" }), ["0", "1", "-1", "-9223372036854775808", "9223372036854775807"]);
  assert.deepEqual(rare({ type: "decimal", precision: 5, scale: 2 }), ["0", "1", "-1", "-999.99", "999.99", "123.45"]);
  assert.deepEqual(rare({ type: "decimal", precision: 2, scale: 2 }).slice(3), ["-0.99", "0.99", "0.12"]);
  const whole = rare({ type: "decimal", precision: 38, scale: 0 });
  assert.deepEqual(whole.slice(4), ["9".repeat(38), "12345678901234567890123456789012345678"]);
  const floats = rare({ type: "float" });
  assert.ok(floats.some((value) => Object.is(value, -0)));
  assert.ok(floats.includes(1.7976931348623157e308) && floats.includes(-1.7976931348623157e308));
});

test("S-053.2: the first and last days and moments, a leap day, the end of a year and a change of the clock", () => {
  const has = (type: "date" | "time" | "datetime" | "zonedDatetime" | "period" | "money", ...wanted: unknown[]) => {
    const texts = rare({ type }).map((value) => JSON.stringify(value));
    for (const value of wanted) {
      assert.ok(texts.includes(JSON.stringify(value)), `${type}: ${JSON.stringify(value)}`);
    }
  };
  has("date", "1000-01-01", "9999-12-31", "2028-02-29");
  has("time", "00:00:00", "23:59:59");
  has("datetime", "1000-01-01T00:00:00Z", "9999-12-31T23:59:59.999Z", "2028-02-29T12:00:00Z");
  has("datetime", "2026-12-31T23:59:59.999Z", "2027-01-01T00:00:00.000Z", "2026-03-29T01:00:00Z");
  has("zonedDatetime", { local: "2026-03-29T02:30:00", zone: "Europe/Berlin" });
  has("zonedDatetime", { local: "1000-01-02T00:00:00", zone: "America/Metlakatla" });
  has("zonedDatetime", { local: "9999-12-30T23:59:59", zone: "Etc/GMT+12" });
  has("period", { start: "1000-01-01T00:00:00Z", end: null });
  has("money", { amount: "-999999999999999.9999", currency: "AAA" }, { amount: "1", currency: "ZZZ" });
});

test("S-053.2: both values of a boolean, and at most 20 options", () => {
  assert.deepEqual(rare({ type: "boolean" }), [true, false]);
  assert.deepEqual(rare({ type: "enum", options }), options.slice(0, 20));
});

test("S-053.2: a relation to none, to one and to two in both orders", () => {
  const [first, second] = records;
  const relation = { ...base, type: "relation", target: { id: "col_y", owner: "app" }, global: true } as const;
  assert.deepEqual(rareValues(relation, records), [null, first]);
  const { required, unique, ...rest } = relation;
  assert.deepEqual(rareValues({ ...rest, many: true }, records), [[], [first], [first, second], [second, first]]);
});

test("S-053.2: an optional field also gets no value, once", () => {
  assert.deepEqual(rareValues({ ...base, type: "boolean", required: false }, records), [true, false, null]);
  const relation = { ...base, required: false, type: "relation", target: { id: "col_y", owner: "app" } } as const;
  assert.deepEqual(rareValues({ ...relation, global: true }, records), [null, records[0]]);
});

test("(S) S-053.2: of each type there are two valid values, one for Acme and one for Birch, and nothing in them is the same", () => {
  /** What a database that ignores capitals and spaces at the end sees, for each part. */
  const seen = (value: unknown) =>
    (typeof value === "object" && value !== null ? Object.values(value) : [value]).map((part) =>
      String(part).toLowerCase().trim(),
    );
  for (const shape of widest) {
    const values = validValues(shape, 2);
    assert.equal(values.length, 2, shape.type);
    assert.deepEqual(refusedOf(shape, values), [], shape.type);
    const [acme = [], birch = []] = values.map(seen);
    assert.ok(
      acme.every((part, at) => part !== "" && part !== birch[at]),
      shape.type,
    );
  }
});

test("(S) S-053.2: the types without a value are named, because a leak of them would not be seen", () => {
  assert.deepEqual(Object.keys(withoutValues).sort(), ["file", "number", "relation", "state"]);
});

const few: readonly (readonly [Shape, count: number, values: readonly unknown[]])[] = [
  [{ type: "enum", options: ["only"] }, 2, ["only"]],
  [{ type: "boolean" }, 4, [true, false]],
  [{ type: "integer", min: 3, max: 4 }, 4, [3, 4]],
  // No number is 0 while there is another one.
  [{ type: "integer", min: -2, max: 1 }, 4, [1, -1, -2]],
  [{ type: "integer", min: -5, max: -4 }, 1, [-4]],
  [{ type: "integer", min: 0, max: 0 }, 2, [0]],
  [{ type: "decimal", precision: 1, scale: 0 }, 2, ["1", "2"]],
  [{ type: "decimal", precision: 1, scale: 1 }, 10, [1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => `0.${digit}`)],
  [{ type: "decimal", precision: 38, scale: 0 }, 1, ["1"]],
  [{ type: "decimal", precision: 5, scale: 2 }, 1, ["0.01"]],
];
test("S-053.2: narrow settings give fewer values, and never one that is refused or there twice", () => {
  for (const [shape, count, values] of few) {
    assert.deepEqual(validValues(shape, count), values, JSON.stringify(shape));
  }
  const [short, long] = [validValues({ type: "string", max: 1 }, 30), validValues({ type: "string", max: 2 }, 30)];
  assert.deepEqual([short.length, short[25], long.length, long[26]], [26, "z", 30, "aa"]);
  for (const shape of widest) {
    const values = validValues(shape, 100);
    assert.deepEqual(refusedOf(shape, values), [], shape.type);
    assert.equal(new Set(values.map((value) => JSON.stringify(value))).size, values.length, shape.type);
  }
});
