import assert from "node:assert/strict";
import { test } from "node:test";
import { makeRequestCounts } from "../../src/limits/request-counts.ts";

const tenPerHour = { most: 10, milliseconds: 3_600_000 };
const minute = 60_000;

/** How many of so many requests at once pass. */
const passed = (counts: ReturnType<typeof makeRequestCounts>, key: string, requests: number) =>
  Array.from({ length: requests }, () => counts.count(key, tenPerHour)).filter((one) => "giveBack" in one).length;

test("the window slides, and the time to try again is right to the second", () => {
  let now = 59 * minute;
  const counts = makeRequestCounts(() => now);
  assert.equal(passed(counts, "ana", 50), 10);
  assert.equal(passed(counts, "tom", 1), 1);
  now = 61 * minute;
  const { retryAfterSeconds = 0 } = counts.count("ana", tenPerHour);
  // The ten came at 0:59. They count until the step of three minutes in which they came is a whole hour old.
  assert.equal(retryAfterSeconds, 59 * 60);
  now += (retryAfterSeconds - 1) * 1_000;
  assert.equal(passed(counts, "ana", 1), 0);
  now += 1_000;
  assert.equal(passed(counts, "ana", 50), 10);
});

test("a request that is given back leaves its place to the next, and only once", () => {
  const counts = makeRequestCounts(() => 0);
  const first = counts.count("ana", tenPerHour);
  assert.equal(passed(counts, "ana", 50), 9);
  first.giveBack?.();
  first.giveBack?.();
  assert.equal(passed(counts, "ana", 50), 1);
});

test("a flood of other callers wipes the count of nobody who goes on asking", () => {
  const counts = makeRequestCounts(() => 0, 100);
  assert.deepEqual([passed(counts, "ana", 10), passed(counts, "quiet", 10)], [10, 10]);
  for (let index = 0; index < 1_000; index += 1) {
    counts.count(`stranger ${index}`, tenPerHour);
    assert.equal(passed(counts, "ana", 1), 0);
  }
  assert.equal(passed(counts, "quiet", 1), 1); // Forgotten, so the memory has a limit.
});
