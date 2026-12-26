// When work at fixed times is due, also when the clocks change.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { nextTimes, readTimes } from "../../src/times/times.ts";

/** The next ones after `after`, in UTC without seconds. */
function next(times: string | readonly string[], after: string, count: number, zone?: string): string[] {
  const read = readTimes(times, zone);
  assert.ok(read.ok, JSON.stringify(read));
  return nextTimes(read.times, Date.parse(after), count).map((moment) => new Date(moment).toISOString().slice(0, 16));
}

/** As if the computer stood in this zone. */
function runIn(t: TestContext, zone: string): void {
  const { TZ: before } = process.env;
  t.after(() => {
    if (before === undefined) {
      delete process.env["TZ"];
    } else {
      process.env["TZ"] = before;
    }
  });
  process.env["TZ"] = zone;
  assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
}

for (const own of ["UTC", "Pacific/Auckland"]) {
  const where = `on a computer in ${own}`;
  test(`the next times of each kind, in order, each once, and none that is due at this very moment, ${where}`, (t) => {
    runIn(t, own);
    const friday = "2027-01-01T08:00:00Z";
    assert.deepEqual(next("15 minutes", friday, 2), ["2027-01-01T08:15", "2027-01-01T08:30"]);
    assert.deepEqual(next("1 minute", "2027-01-01T08:00:59.999Z", 1), ["2027-01-01T08:01"]);
    assert.deepEqual(next("45 minutes", "2027-01-01T23:00:00Z", 2), ["2027-01-01T23:15", "2027-01-02T00:00"]);
    assert.deepEqual(next("1440 minutes", friday, 1), ["2027-01-02T00:00"]);
    assert.deepEqual(next("6 hours", "2027-01-01T18:00:00Z", 2), ["2027-01-02T00:00", "2027-01-02T06:00"]);
    assert.deepEqual(next("24 hours", friday, 2), ["2027-01-02T00:00", "2027-01-03T00:00"]);
    assert.deepEqual(next("day at 08:00", friday, 2), ["2027-01-02T08:00", "2027-01-03T08:00"]);
    assert.deepEqual(next("day at 08:00", "2027-01-01T07:59:59.999Z", 1), ["2027-01-01T08:00"]);
    assert.deepEqual(next("monday at 08:00", friday, 2), ["2027-01-04T08:00", "2027-01-11T08:00"]);
    assert.deepEqual(next("sunday at 23:59", friday, 1), ["2027-01-03T23:59"]);
    assert.deepEqual(next("weekday at 08:00", friday, 2), ["2027-01-04T08:00", "2027-01-05T08:00"]);
    assert.deepEqual(next("month on 1 at 08:00", friday, 2), ["2027-02-01T08:00", "2027-03-01T08:00"]);
    assert.deepEqual(next("month on 31 at 00:00", "2027-01-31T00:00:00Z", 2), ["2027-03-31T00:00", "2027-05-31T00:00"]);
    assert.deepEqual(next("month on 29 at 08:00", "2027-01-30T00:00:00Z", 1), ["2027-03-29T08:00"]);
    assert.deepEqual(next("month on 29 at 08:00", "2028-01-30T00:00:00Z", 1), ["2028-02-29T08:00"]);
    assert.deepEqual(next("month on the last day at 23:00", "2027-01-31T23:00:00Z", 2), [
      "2027-02-28T23:00",
      "2027-03-31T23:00",
    ]);
    assert.deepEqual(next("month on the last day at 23:00", "2028-02-01T00:00:00Z", 1), ["2028-02-29T23:00"]);
    // Monday at 8 is in both.
    assert.deepEqual(next(["monday at 08:00", "day at 08:00", "monday at 07:00"], "2027-01-03T08:00:00Z", 3), [
      "2027-01-04T07:00",
      "2027-01-04T08:00",
      "2027-01-05T08:00",
    ]);
    assert.deepEqual(next("day at 08:00", "2026-12-31T00:00:00Z", 1, "Asia/Tokyo"), ["2026-12-31T23:00"]);
    // Monday and the 1st in Berlin, and still the day before in UTC.
    assert.deepEqual(next("monday at 00:30", friday, 1, "Europe/Berlin"), ["2027-01-03T23:30"]);
    assert.deepEqual(next("month on 1 at 00:30", friday, 1, "Europe/Berlin"), ["2027-01-31T23:30"]);
  });

  test(`a time that the clocks jump over is due later by as much, and one that comes twice is due the first time alone, ${where}`, (t) => {
    runIn(t, own);
    const berlin = "Europe/Berlin";
    assert.deepEqual(next("day at 02:30", "2027-03-27T00:00:00Z", 3, berlin), [
      "2027-03-27T01:30",
      "2027-03-28T01:30", // 03:30 there
      "2027-03-29T00:30",
    ]);
    // 02:30 and 03:30 are one moment on that day, and 02:45 comes behind it.
    assert.deepEqual(next(["day at 02:30", "day at 02:45", "day at 03:30"], "2027-03-28T00:00:00Z", 3, berlin), [
      "2027-03-28T01:30",
      "2027-03-28T01:45",
      "2027-03-29T00:30",
    ]);
    assert.deepEqual(next("day at 02:30", "2027-10-31T00:00:00Z", 2, berlin), ["2027-10-31T00:30", "2027-11-01T01:30"]);
    // Between the first 02:30 and the second.
    assert.deepEqual(next("day at 02:30", "2027-10-31T01:00:00Z", 1, berlin), ["2027-11-01T01:30"]);
    assert.deepEqual(next("6 hours", "2027-03-28T00:00:00Z", 2, berlin), ["2027-03-28T06:00", "2027-03-28T12:00"]);
    // Santiago goes from 00:00 to 01:00, so midnight is due at 1 o'clock of the same date.
    assert.deepEqual(next("day at 00:00", "2027-09-04T04:00:00Z", 2, "America/Santiago"), [
      "2027-09-05T04:00",
      "2027-09-06T03:00",
    ]);
    // Lord Howe jumps by half an hour.
    assert.deepEqual(next("day at 02:15", "2027-10-02T00:00:00Z", 1, "Australia/Lord_Howe"), ["2027-10-02T15:45"]);
    assert.deepEqual(next("day at 01:45", "2027-04-03T00:00:00Z", 2, "Australia/Lord_Howe"), [
      "2027-04-03T14:45",
      "2027-04-04T15:15",
    ]);
    // Samoa had no Friday, 30 December 2011. Asked on Saturday at 02:00, that run is still to come.
    assert.deepEqual(next("friday at 08:00", "2011-12-30T12:00:00Z", 1, "Pacific/Apia"), ["2011-12-30T18:00"]);
    // Each day, it falls together with that of the 31st.
    assert.deepEqual(next("day at 08:00", "2011-12-29T00:00:00Z", 3, "Pacific/Apia"), [
      "2011-12-29T18:00",
      "2011-12-30T18:00",
      "2011-12-31T18:00",
    ]);
  });
}

test("every mistake in the times and the zone is named at once, with what is possible in its place", () => {
  const mistakesIn = (times: unknown, zone?: unknown) => {
    const read = readTimes(times, zone);
    return read.ok ? [] : read.problems.map(({ at, message, fix }) => `${at} ${message} ${fix}`);
  };
  const forms = `write a time such as "15 minutes", "6 hours", "day at 08:00", "monday at 08:00", "weekday at 08:00", "month on 1 at 08:00" or "month on the last day at 23:00".`;
  for (const [text, message, fix] of [
    ["5 hours", "does not divide a day evenly.", `write "4 hours" or "6 hours".`],
    ["7 minutes", "does not divide a day evenly.", `write "6 minutes" or "8 minutes".`],
    ["25 hours", "does not divide a day evenly.", `write "24 hours".`],
    ["0 hours", "does not divide a day evenly.", `write "1 hour".`],
    ["1441 minutes", "does not divide a day evenly.", `write "1440 minutes".`],
    ["1 hours", "has the wrong ending.", `write "1 hour".`],
    ["6 hour", "has the wrong ending.", `write "6 hours".`],
    ["day at 8:00", "has no time that a day has.", "write two digits, a colon and two digits, from 00:00 to 23:59."],
    ["day at 24:00", "has no time that a day has.", "write two digits, a colon and two digits, from 00:00 to 23:59."],
    ["month on 32 at 08:00", "has no day that a month has.", `write a day from 1 to 31, or "the last day".`],
    ["month on 0 at 08:00", "has no day that a month has.", `write a day from 1 to 31, or "the last day".`],
    ["month on 01 at 08:00", "has no day that a month has.", `write a day from 1 to 31, or "the last day".`],
    ["day  at 08:00", "is no time that can be read.", forms],
    ["Monday at 08:00", "is no time that can be read.", forms],
    ["", "is no time that can be read.", forms],
  ] as const) {
    assert.deepEqual(mistakesIn(text), [`times ${JSON.stringify(text)} ${message} ${fix}`]);
  }
  const list = "write one text, or a list of 1 to 24.";
  assert.deepEqual(mistakesIn(8), [`times is neither a text nor a list of them. ${list}`]);
  assert.deepEqual(mistakesIn([]), [`times has 0 texts. ${list}`]);
  assert.deepEqual(mistakesIn(Array.from({ length: 25 }, (_, hour) => `day at 00:${hour + 10}`)), [
    `times has 25 texts. ${list}`,
  ]);
  assert.equal(mistakesIn(Array.from({ length: 24 }, (_, hour) => `day at 00:${hour + 10}`)).length, 0);
  assert.deepEqual(mistakesIn(["5 hours", "day at 08:00", "day at 08:00", 7], "+02:00"), [
    `times[0] "5 hours" does not divide a day evenly. write "4 hours" or "6 hours".`,
    `times[2] "day at 08:00" stands there already. take it out.`,
    `times[3] is no text. ${forms}`,
    `zone "+02:00" is no time zone. write the name of a time zone, such as Europe/Berlin.`,
  ]);
  assert.deepEqual(mistakesIn("day at 08:00", "Mars/Base"), [
    `zone "Mars/Base" is no time zone. write the name of a time zone, such as Europe/Berlin.`,
  ]);
});
