// A time with a zone is taken only if it can be saved: its moment in UTC has to have a year from 1000 to 9999, and `Temporal`
// has to know the zone (RFC 14 rule 45, narrowed).
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue } from "@unpublished/schema";

const local = "local: a day that exists and a time, as YYYY-MM-DDTHH:MM:SS, from 1000-01-02 to 9999-12-30";
const zone = "zone: the name of a time zone, such as Europe/Berlin";
const faultsOf = (at: string, name: string) => {
  const outcome = checkValue({ type: "zonedDatetime" }, { local: at, zone: name });
  return outcome.ok ? [] : outcome.faults;
};
const allZones = [...Intl.supportedValuesOf("timeZone"), "Etc/GMT-14", "Etc/GMT+12"];

test("RFC 14 rule 45: the first and last day of a time with a zone are the same in every zone", () => {
  for (const name of allZones) {
    for (const at of ["1000-01-02T00:00:00", "9999-12-30T23:59:59"]) {
      assert.deepEqual(faultsOf(at, name), [], `${at} ${name}`);
    }
    for (const at of ["1000-01-01T23:59:59", "9999-12-31T00:00:00"]) {
      assert.deepEqual(faultsOf(at, name), [local], `${at} ${name}`);
    }
  }
});

test("RFC 14 rule 45: a zone needs a name that both `Intl` and `Temporal` know", () => {
  for (const name of ["EST", "UTC", "US/Pacific", "europe/paris"]) {
    assert.deepEqual(faultsOf("2026-03-29T02:30:00", name), [], name);
  }
  // `Temporal` alone takes the last two, and `Intl` alone the others.
  for (const name of ["PST", "IST", "JST", "T12:00Z", "T12:00[Europe/Paris]"]) {
    assert.deepEqual(faultsOf("2026-03-29T02:30:00", name), [zone], name);
  }
});

test("RFC 14 rule 45: a wrong day is no fault of the zone, and both are named when both are wrong", () => {
  assert.deepEqual(faultsOf("9999-12-31T23:59:59", "America/New_York"), [local]);
  assert.deepEqual(faultsOf("9999-12-31T23:59:59", "PST"), [local, zone]);
});

test("RFC 14 rule 45: a date, a datetime and a period keep the whole years 1000 to 9999", () => {
  const [first, last] = ["1000-01-01T00:00:00Z", "9999-12-31T23:59:59.999Z"];
  for (const value of ["1000-01-01", "9999-12-31"]) {
    assert.deepEqual(checkValue({ type: "date" }, value), { ok: true, value });
  }
  for (const value of [first, last]) {
    assert.deepEqual(checkValue({ type: "datetime" }, value), { ok: true, value });
  }
  const value = { start: first, end: last };
  assert.deepEqual(checkValue({ type: "period" }, value), { ok: true, value });
});
