// Long texts are written in several statements, because a server takes none of any length.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inGroups } from "../src/statement-size.ts";

/** As it is counted: with the two quotes around it. */
const text = (length: number) => "x".repeat(length - 2);

test("a group has a million characters at most, and a row that is longer is alone", () => {
  const lengthsOf = (...lengths: number[]) =>
    inGroups(lengths.map(text), (row) => row).map((group) => group.map((row) => row.length + 2));
  assert.deepEqual(lengthsOf(), []);
  assert.deepEqual(lengthsOf(400_000, 600_000, 10), [[400_000, 600_000], [10]]);
  assert.deepEqual(lengthsOf(400_000, 600_001, 10), [[400_000], [600_001, 10]]);
  assert.deepEqual(lengthsOf(10, 1_000_001, 10, 10), [[10], [1_000_001], [10, 10]]);
});

test("a group has no more rows than it may, and then the characters count anew", () => {
  assert.deepEqual(
    inGroups([1, 2, 3, 4, 5], () => "x", 2),
    [[1, 2], [3, 4], [5]],
  );
  const long = [600_000, 10, 600_000, 10].map(text);
  assert.deepEqual(
    inGroups(long, (row) => row, 2).map((group) => group.length),
    [2, 2],
  );
});
