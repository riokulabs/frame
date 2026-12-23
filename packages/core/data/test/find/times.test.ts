import assert from "node:assert/strict";
import { test } from "node:test";
import { readQuestion } from "../../src/find/read-question.ts";
import { model, pointing, ref } from "./support/helpdesk.ts";

const berlin = "Europe/Berlin";
const at = (now: string, zone = "UTC") => ({ now: Date.parse(now), zone });
const june = at("2026-06-01T23:30:00Z", berlin);
const compared = (field: string, value: unknown, op = "gte") => ({ field, op, value });
const ask = (where: unknown, asked = june) => readQuestion(model, { from: "ticket", where }, asked);

/** What stands in the condition in place of `value`. */
function worked(type: "date" | "datetime", value: unknown, asked = june): unknown {
  const outcome = ask(compared(`a${type}`, value), asked);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const { condition } = outcome.question.where ?? assert.fail("There is no condition.");
  return "value" in condition ? condition.value : assert.fail("It is no comparison.");
}
/** The place and the text of each fault. */
function refused(where: unknown, asked = june): unknown[] {
  const outcome = ask(where, asked);
  assert.ok(!outcome.ok, JSON.stringify(where));
  assert.equal(outcome.code, "input.invalid");
  return outcome.faults.map(({ field, message }) => [field, message]);
}

test("RFC 27 rule 3: a time is worked out in its zone, also when the clock changes", () => {
  const spring = at("2026-03-29T12:00:00Z", berlin);
  const autumn = at("2026-10-25T12:00:00Z", berlin);
  const expected: [value: unknown, asked: ReturnType<typeof at>, moment: string][] = [
    [{ now: true }, at("2026-06-01T23:30:00.123Z", berlin), "2026-06-01T23:30:00.123Z"],
    [{ startOf: "day" }, june, "2026-06-01T22:00:00.000Z"],
    // A day of 23 hours, and one of 25.
    [{ startOf: "day", add: 0 }, spring, "2026-03-28T23:00:00.000Z"],
    [{ startOf: "day", add: 1 }, spring, "2026-03-29T22:00:00.000Z"],
    [{ startOf: "day", add: 0 }, autumn, "2026-10-24T22:00:00.000Z"],
    [{ startOf: "day", add: 1 }, autumn, "2026-10-25T23:00:00.000Z"],
    // There is no midnight on this day, so it begins at 01:00.
    [{ startOf: "day" }, at("2018-11-04T12:00:00Z", "America/Sao_Paulo"), "2018-11-04T03:00:00.000Z"],
    // A Sunday, a Monday, and a week over the end of a year.
    [{ startOf: "week" }, at("2026-06-07T12:00:00Z"), "2026-06-01T00:00:00.000Z"],
    [{ startOf: "week" }, at("2026-06-08T00:00:00Z"), "2026-06-08T00:00:00.000Z"],
    [{ startOf: "week" }, at("2027-01-01T12:00:00Z"), "2026-12-28T00:00:00.000Z"],
    [{ startOf: "week", add: -1 }, at("2027-01-01T12:00:00Z"), "2026-12-21T00:00:00.000Z"],
    [{ startOf: "month", add: 1 }, at("2026-01-31T12:00:00Z"), "2026-02-01T00:00:00.000Z"],
    [{ startOf: "year", add: -1 }, at("2026-07-15T12:00:00Z"), "2025-01-01T00:00:00.000Z"],
    [{ startOf: "day", add: -10_000 }, at("2026-06-01T12:00:00Z"), "1999-01-14T00:00:00.000Z"],
  ];
  for (const [value, asked, moment] of expected) {
    assert.equal(worked("datetime", value, asked), moment, JSON.stringify(value));
  }
  assert.equal(worked("date", { today: 0 }), "2026-06-02");
  assert.equal(worked("date", { today: -2 }), "2026-05-31");
});

test("RFC 27 rule 4: a zone of its own comes before that of the workspace", () => {
  assert.equal(worked("date", { today: 0, zone: "UTC" }), "2026-06-01");
  assert.equal(worked("datetime", { startOf: "day", zone: "America/New_York" }), "2026-06-01T04:00:00.000Z");
  // Small and capital letters are the same in it.
  assert.equal(worked("date", { today: 0, zone: "europe/berlin" }), "2026-06-02");
  assert.equal(worked("date", { today: 0, zone: "utc" }), "2026-06-01");
});

test("RFC 27 rule 4: every time of a question has one now: in a list, below not and in related records", () => {
  const now = { now: true };
  const where = {
    and: [
      compared("adatetime", [now, "2026-01-01T00:00:00Z", { startOf: "day" }], "in"),
      { not: compared("createdAt", now) },
      { or: [{ relation: "message.ticket", some: compared("sent", now) }] },
    ],
  };
  const include = { "message.ticket": { where: compared("sent", now) } };
  const outcome = readQuestion(model, { from: "ticket", where, include }, june);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const moment = "2026-06-01T23:30:00.000Z";
  const form = "datetime";
  const sent = { field: ref("fld_sent"), op: "gte", value: moment, form };
  assert.deepEqual(outcome.question.where?.condition, {
    and: [
      {
        ...{ field: ref("fld_adatetime"), op: "in", form },
        value: [moment, "2026-01-01T00:00:00Z", "2026-06-01T22:00:00.000Z"],
      },
      { not: { field: { system: "createdAt" }, op: "gte", value: moment, form } },
      {
        or: [
          {
            relation: { from: pointing("message", "ticket") },
            ...{ collection: ref("col_message"), some: sent },
          },
        ],
      },
    ],
  });
  assert.deepEqual(outcome.question.include[0]?.question.where?.condition, sent);
});

const aTime =
  'Expected: a time as text, { "now": true }, or { "startOf": "day" } with "week", "month" or "year" as well, and ' +
  'with "add" and "zone" if needed.';
const aDay = 'Expected: a day as text, or { "today": 0 }, with "zone" if needed.';
const aNumber = "Expected: a whole number from -10,000 to 10,000.";
const aZone = "Expected: the name of a time zone, such as Europe/Berlin.";
const inRange = "Expected: a time from the year 1000 to 9999.";

test("RFC 27 rule 3: any other form is refused at its place", () => {
  const forTime: [value: object, place: string, message: string][] = [
    ...[{}, { now: false }, { now: true, add: 1 }, { startOf: "hour" }, { startOf: "toString" }, { today: 0 }].map(
      (value): [object, string, string] => [value, "value", aTime],
    ),
    [{ startOf: "day", more: 1 }, "value", aTime],
    ...[1.5, "1", null, -10_001, 10_001].map((add): [object, string, string] => [
      { startOf: "day", add },
      "value.add",
      aNumber,
    ]),
    [{ startOf: "year", add: 10_000 }, "value", inRange],
    [{ startOf: "year", add: -1027 }, "value", inRange],
  ];
  for (const [value, place, message] of forTime) {
    assert.deepEqual(refused(compared("adatetime", value)), [[`where.${place}`, message]], JSON.stringify(value));
  }
  for (const value of [{}, { now: true }, { startOf: "day" }, { today: 0, add: 1 }]) {
    assert.deepEqual(refused(compared("adate", value)), [["where.value", aDay]], JSON.stringify(value));
  }
  for (const today of [null, "0", 0.5, -10_001]) {
    assert.deepEqual(refused(compared("adate", { today })), [["where.value.today", aNumber]]);
  }
  // Only a day and a time can be worked out. A text would be compared with a moment that nobody meant.
  for (const [field = "", op] of [
    ["body", "contains"],
    ["atime", "eq"],
    ["id", "eq"],
  ]) {
    assert.equal(refused(compared(field, { now: true }, op)).length, 1, field);
  }
});

test("RFC 27 rule 3: a zone that is no name is refused, and never repeated", () => {
  const hostile = ["Europe/Berlin'; drop table ticket; --", 'Europe/"Berlin', "a".repeat(1_000_000)];
  // Temporal reads a zone out of each of these, but none is a name.
  const read = ["+02:00", "+0200", "+02", "-00:00", "T00Z", "t12:00z", "T12:00[Europe/Berlin]"];
  read.push("2020-01-01T00:00+02:00");
  // Nearly a name.
  read.push("UTC\0", "UTC ", "UTC\n", "Europe/Berl\u0131n");
  for (const zone of ["", "Berlin", null, 1, ...hostile, "SystemV/AST4", ...read]) {
    assert.deepEqual(refused(compared("adate", { today: 0, zone })), [["where.value.zone", aZone]]);
    assert.deepEqual(refused(compared("adatetime", { startOf: "day", zone })), [["where.value.zone", aZone]]);
  }
});

test("RFC 27 rule 1: the faults of times come together with all others, each one once", () => {
  const where = { and: [compared("adatetime", [{ now: 1 }, 5], "in"), compared("nothing", 1), compared("adate", {})] };
  const places = refused(where).map((fault) => (fault as unknown[])[0]);
  assert.deepEqual(places.sort(), [
    "where.and[0].value[0]",
    "where.and[0].value[1]",
    "where.and[1].field",
    "where.and[2].value",
  ]);
});

test("RFC 27 rule 1: in a condition that is too large, no time is looked at", () => {
  const outcome = ask(
    compared(
      "adatetime",
      Array.from({ length: 1001 }, () => ({ now: 1 })),
      "in",
    ),
  );
  assert.ok(!outcome.ok);
  assert.equal(outcome.code, "data.query_too_large");
  assert.deepEqual(
    outcome.faults.map(({ limit }) => limit),
    [{ most: 1000, found: 1001 }],
  );
});
