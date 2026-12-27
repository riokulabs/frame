import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { repositoryFiles } from "../files.ts";
import { filesOf } from "./parts.ts";

const root = join(import.meta.dirname, "../../..");

test("the parts that CI runs have each file that needs a database, and each once", () => {
  const files = repositoryFiles(root).filter((file) => file.endsWith(".db-test.ts"));
  assert.ok(files.length > 0);
  const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const [, list = "", count] =
    /^ {2}databases:\n[\s\S]+?^ {8}part: \[([\d, ]+)\]\n[\s\S]+^ {10}DATABASE_PART: \$\{\{ matrix\.part \}\}\/(\d+)$/mu.exec(
      workflow,
    ) ?? [];
  const parts = list.split(", ").map((number) => filesOf(files, `${number}/${count}`));
  assert.deepEqual(parts.flat().sort(), files.toSorted());
});

test("every machine divides the files in the same way, whatever their order, and each file is in one part", () => {
  const files = ["a", "b", "c", "d", "e", "long", "new", "new too"];
  const seconds = { a: 5, b: 5, c: 5, d: 5, e: 5, long: 9, gone: 50 };
  for (const order of [files, files.toReversed()]) {
    const parts = ["1/3", "2/3", "3/3"].map((part) => filesOf(order, part, seconds));
    // Nobody has measured the new ones, so each counts 3. No part has much more to do than the others.
    assert.deepEqual(parts, [
      ["e", "long"],
      ["a", "c", "new"],
      ["b", "d", "new too"],
    ]);
    assert.deepEqual(filesOf(order, undefined, seconds), order);
  }
});

test("refuses a part that is none, because its files would run nowhere", () => {
  for (const part of ["", "4/3", "10/9", "0/3", "1", "1/3 ", "/3", "a/b"]) {
    assert.throws(
      () => filesOf(["a"], part),
      { message: /^DATABASE_PART is ".*"\. Write which part of how many/u },
      part,
    );
  }
});
