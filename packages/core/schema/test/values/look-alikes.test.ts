import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue, type ValueShape } from "@unpublished/schema";

/** A good text for each type that takes one, and for each part. `wrap` puts it where it belongs. */
const texts: [shape: ValueShape, good: string, wrap?: (text: unknown) => object][] = [
  [{ type: "string", max: 9 }, "a"],
  [{ type: "text" }, "a"],
  [{ type: "enum", options: ["low"] }, "low"],
  [{ type: "bigint" }, "7"],
  [{ type: "decimal", precision: 4, scale: 2 }, "10.00"],
  [{ type: "date" }, "2026-02-03"],
  [{ type: "time" }, "09:00:00"],
  [{ type: "datetime" }, "2026-02-03T09:00:00Z"],
  [{ type: "id" }, "0190a5c4-7b1e-7000-8000-0123456789ab"],
  [{ type: "money" }, "10.00", (amount) => ({ amount, currency: "EUR" })],
  [{ type: "money" }, "EUR", (currency) => ({ amount: "10.00", currency })],
  [{ type: "zonedDatetime" }, "2026-02-03T09:00:00", (local) => ({ local, zone: "UTC" })],
  [{ type: "zonedDatetime" }, "Europe/Berlin", (zone) => ({ local: "2026-02-03T09:00:00", zone })],
  [{ type: "period" }, "2026-02-03T09:00:00Z", (start) => ({ start, end: null })],
  [{ type: "period" }, "2026-02-03T09:00:00Z", (end) => ({ start: "2026-02-03T08:00:00Z", end })],
];

test("RFC 14 rule 45: what only turns into a good text, or has a line break after it, is one fault", () => {
  for (const [shape, good, wrap = (text: unknown) => text] of texts) {
    assert.ok(checkValue(shape, wrap(good)).ok, `${shape.type}: ${good}`);
    // A pattern and `Intl` both accept a list with one text.
    const lookAlikes: unknown[] = [[good], Object(good), { toString: () => good }, { toString: good }];
    if (shape.type !== "string" && shape.type !== "text") {
      lookAlikes.push(`${good}\n`);
    }
    for (const [index, value] of lookAlikes.entries()) {
      const outcome = checkValue(shape, wrap(value));
      assert.equal(outcome.ok ? 0 : outcome.faults.length, 1, `${shape.type}: ${good}, look-alike ${index}`);
    }
  }
});
