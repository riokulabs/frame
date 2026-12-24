// The time and the IDs of a test (RFC 33 rules 11 and 12), without an app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { testClock } from "../../src/app/clock.ts";
import { testIds } from "../../src/app/ids.ts";

const start = "2026-01-05T09:00:00.000Z";
const version7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test("RFC 33 rule 11: the clock begins at a fixed time, and stands still until it is set", () => {
  const clock = testClock();
  assert.equal(clock.now, start);
  clock.set("2027-01-06T09:00:00.5Z");
  assert.equal(clock.now, "2027-01-06T09:00:00.500Z");
  clock.set("2020-02-29T00:00:00Z");
  assert.equal(clock.now, "2020-02-29T00:00:00.000Z");
});

test("RFC 33 rule 11: a text that is no time or has no zone is an error, and the clock stays", () => {
  const clock = testClock();
  for (const wrong of ["tomorrow", "", "2027-01-06", "2027-01-06T09:00:00", "2027-02-30T09:00:00Z", undefined]) {
    assert.throws(() => clock.set(wrong as string), /^TypeError: The clock of a test cannot be set to .* in UTC/);
    assert.equal(clock.now, start);
  }
});

test("RFC 33 rule 12: an ID holds the time, the workspace, the request and the counter, in this order", () => {
  const ids = testIds(testClock());
  // 2026-01-05T09:00:00.000Z is 0x019b8d627a80 milliseconds.
  assert.equal(ids.workspace(), "019b8d62-7a80-7000-8040-000000000000");
  const second = ids.workspace();
  assert.equal(second, "019b8d62-7a80-7000-8080-000000000000");
  const makeId = ids.newIds(second);
  assert.deepEqual(
    [makeId(), makeId()],
    ["019b8d62-7a80-7000-8080-000000400000", "019b8d62-7a80-7000-8080-000000400001"],
  );
  assert.equal(ids.newIds(second)(), "019b8d62-7a80-7000-8080-000000800000");
});

test("RFC 33 rule 12: an ID has the time at which its request was called, and stays different when the clock goes back", () => {
  const clock = testClock();
  const ids = testIds(clock);
  const workspace = ids.workspace();
  const made: string[] = [workspace];
  // Before 1970 too: this form has no place for such a time.
  for (const time of [start, "2027-01-06T09:00:00Z", start, "1969-01-01T00:00:00Z", "1000-01-01T00:00:00Z"]) {
    clock.set(time);
    const makeId = ids.newIds(workspace);
    clock.set("9999-12-31T23:59:59.999Z");
    made.push(makeId(), makeId());
  }
  assert.equal(new Set(made).size, 11);
  for (const id of made) {
    assert.match(id, version7);
  }
  assert.deepEqual(
    made.map((id) => id.slice(0, 13)),
    [
      ...["019b8d62-7a80", "019b8d62-7a80", "019b8d62-7a80", "01a2ea3a-0280", "01a2ea3a-0280"],
      ...["019b8d62-7a80", "019b8d62-7a80", "00000000-0000", "00000000-0000", "00000000-0000", "00000000-0000"],
    ],
  );
});

test("(S) RFC 33 rule 12: Acme has the same IDs whether Birch is there or not, and none in common", () => {
  const alone = testIds(testClock());
  const acmeAlone = alone.workspace(1);
  const both = testIds(testClock());
  const birch = both.workspace(2); // It is made first, and asks first.
  const inBirch = Array.from({ length: 100 }, () => both.newIds(birch)());
  const acme = both.workspace(1);
  const inAcme = Array.from({ length: 100 }, () => both.newIds(acme)());
  assert.deepEqual([acme, ...inAcme], [acmeAlone, ...Array.from({ length: 100 }, () => alone.newIds(acmeAlone)())]);
  assert.equal(new Set([acme, birch, ...inAcme, ...inBirch]).size, 202);
  assert.equal([acme, birch].includes(both.workspace()), false);
});

test("(S) RFC 33 rule 12: a number that has no place left in an ID is an error, and never one of another workspace", () => {
  const ids = testIds(testClock());
  assert.match(ids.workspace(2 ** 20 - 1), version7);
  assert.throws(() => ids.workspace(), RangeError);
});
