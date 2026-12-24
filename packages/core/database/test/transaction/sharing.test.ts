import assert from "node:assert/strict";
import { test } from "node:test";
import { sharing } from "../../src/transaction/sharing.ts";

const answer = { rows: [], columns: [], types: [], count: 0 };

test("RFC 27 rule 42: each statement gets what is left of one time, and none is sent when nothing is left", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const given: (number | undefined)[] = [];
  const takes = [2000, 1000, 1990, 10, 5];
  const query = sharing(async (_text, _values, ms) => {
    given.push(ms);
    now += takes[given.length - 1] ?? 0;
    return answer;
  }, 5000);
  for (const _ of takes) {
    // What passes between two statements does not count.
    now += 700;
    await query("SELECT 1", []).catch((error) => given.push(error.code));
  }
  assert.deepEqual(given, [5000, 3000, 2000, 100, "database.too_slow"]);
});

test("RFC 27 rule 42: a statement that fails has used its time too, and one time inside another ends with the shorter", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const given: (number | undefined)[] = [];
  const thrown = new Error("refused");
  const outside = sharing(async (_text, _values, ms) => {
    given.push(ms);
    now += 600;
    throw thrown;
  }, 1000);
  const inside = sharing(outside, 5000);
  await assert.rejects(inside("SELECT 1", []), (error) => error === thrown);
  await assert.rejects(inside("SELECT 1", []), (error) => error === thrown);
  await assert.rejects(inside("SELECT 1", []), { name: "DatabaseError", code: "database.too_slow" });
  assert.deepEqual(given, [1000, 400]);
});

test("RFC 27 rule 42: what is no number of milliseconds is refused", () => {
  for (const wrong of [0, -1, 1.5, Number.NaN, 2 ** 31]) {
    assert.throws(() => sharing(async () => answer, wrong), TypeError, String(wrong));
  }
});
