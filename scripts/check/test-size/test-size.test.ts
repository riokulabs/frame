import assert from "node:assert/strict";
import { test } from "node:test";
import { compareSize } from "./test-size.ts";

test("more tests than the limit are refused with how many have to go, and nobody can raise the limit or take it out", () => {
  const limits = { testLinesForEachProductLine: 1.5, filesWithDatabase: 10 };
  const size = { testLines: 1500, productLines: 1000, filesWithDatabase: 10 };
  const more = { testLines: 1507, productLines: 1000, filesWithDatabase: 12 };
  assert.deepEqual(compareSize({ size, limits }, { size, limits }).problems, []);

  const [lines = "", files = "", ...others] = compareSize({ size: more, limits }, { size, limits }).problems;
  assert.match(lines, /1507 lines of tests, and 1500 at most.* 7 have to go/u);
  assert.match(files, /12 test files need a database, and 10 at most.* 2 have to go/u);
  assert.deepEqual(others, []);
  // They were there before, and only code of the product went.
  assert.deepEqual(compareSize({ size: { ...more, productLines: 900 }, limits }, { size: more, limits }).problems, []);

  const lower = { testLinesForEachProductLine: 1.4, filesWithDatabase: 9 };
  assert.equal(compareSize({ size, limits }, { size, limits: lower }).problems.length, 2);
  assert.equal(compareSize({ size, limits: {} }, { size, limits }).problems.length, 2);
});
