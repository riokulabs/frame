import assert from "node:assert/strict";
import { test } from "node:test";
import { compareSize } from "./test-size.ts";

test("more tests than the limit are refused with how many have to go, and so is a higher limit", () => {
  const limits = { testLinesForEachProductLine: 1.5, filesWithDatabase: 10 };
  const atLimit = { testLines: 1500, productLines: 1000, filesWithDatabase: 10 };
  assert.deepEqual(compareSize(atLimit, limits, limits).problems, []);
  assert.deepEqual(
    compareSize(atLimit, limits, { testLinesForEachProductLine: 1.6, filesWithDatabase: 11 }).problems,
    [],
  );

  const [lines = "", files = "", ...raised] = compareSize(
    { ...atLimit, testLines: 1507, filesWithDatabase: 12 },
    limits,
    { testLinesForEachProductLine: 1.4, filesWithDatabase: 9 },
  ).problems;
  assert.match(lines, /1507 lines of tests, and 1500 at most.* 7 have to go/u);
  assert.match(files, /12 test files need a database, and 10 at most.* 2 have to go/u);
  assert.equal(raised.length, 2);
});
