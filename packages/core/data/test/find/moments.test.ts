// What `now`, `today` and `startOf` mean in a condition of code, beside a field with a day and one with a time.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DataError, type Moment, now, startOf, today } from "@unpublished/contracts";
import { RaisedDataError } from "../../src/error.ts";
import { readQuestion } from "../../src/find/read-question.ts";
import { longWhereOf } from "../../src/find/where-of-values.ts";
import { model } from "./support/helpdesk.ts";

const asked = { now: Date.parse("2026-03-01T01:30:00Z"), zone: "UTC" };
const read = (where: unknown) =>
  readQuestion(model, { from: "ticket", where: longWhereOf(model, "ticket", where) }, asked);
/** What the database is asked for. */
function worked(field: string, value: Moment): string {
  const outcome = read({ [field]: value });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return JSON.stringify(outcome.question.where?.condition);
}

test("a moment in words is the right day beside a day, and the right time beside a time", () => {
  const cases: readonly (readonly [value: Moment, day: string, time: string])[] = [
    [today(), "2026-03-01", "2026-03-01T00:00:00.000Z"],
    [today("-1 day"), "2026-02-28", "2026-02-28T00:00:00.000Z"],
    [today("1 week"), "2026-03-08", "2026-03-08T00:00:00.000Z"],
    [now(), "2026-03-01", "2026-03-01T01:30:00.000Z"],
    [now("-2 hours"), "2026-02-28", "2026-02-28T23:30:00.000Z"],
    [now("2 weeks"), "2026-03-15", "2026-03-15T01:30:00.000Z"],
  ];
  for (const [value, day, time] of cases) {
    assert.match(worked("adate", value), new RegExp(`"value":"${day}"`, "u"));
    assert.match(worked("adatetime", value), new RegExp(`"value":"${time}"`, "u"));
  }
  assert.match(worked("adatetime", startOf("month")), /"value":"2026-03-01T00:00:00.000Z"/u);
});

test("a length that is none is refused at once, and says what to write", () => {
  const wrong = [
    7,
    -7,
    "0 days",
    "1.5 days",
    "-7days",
    "7 day",
    "1 month",
    "--1 day",
    "10001 days",
    "999999999 weeks",
    null,
  ];
  for (const one of wrong) {
    assert.throws(() => now(one as never), { name: "TypeError", message: /such as now\("-?7 days"\)/u }, String(one));
  }
  assert.throws(() => today("2 hours" as never), { name: "TypeError", message: /in days or weeks/u });
});

test("(S) a moment that somebody sent as JSON is not one of code", () => {
  for (const sent of [{ seconds: -5 }, { now: true, add: 5 }, { kind: "now", seconds: 5 }]) {
    assert.equal(read({ field: "adatetime", op: "gt", value: sent }).ok, false);
    assert.throws(() => read({ adatetime: sent }), TypeError);
  }
});

test("(S) code recognizes a DataError, and cannot make one, also not by a class of its own", () => {
  assert.ok(new RaisedDataError("data.in_use", "It is in use.") instanceof DataError);
  assert.throws(() => Reflect.construct(DataError, ["access.denied", "No"]), TypeError);
  class Mine extends (DataError as unknown as new (code: string, message: string) => object) {}
  assert.throws(() => new Mine("access.denied", "No"), TypeError);
});
