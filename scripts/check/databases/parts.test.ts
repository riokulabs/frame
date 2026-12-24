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
    /^ {8}part: \[([\d, ]+)\]\n[\s\S]+^ {10}DATABASE_PART: \$\{\{ matrix\.part \}\}\/(\d)$/mu.exec(workflow) ?? [];
  const parts = list.split(", ").map((number) => filesOf(files, `${number}/${count}`));
  assert.deepEqual(parts.flat().sort(), files.toSorted());
});

test("takes turns, whatever the order of the files, and without a part gives all", () => {
  const files = ["d", "a", "c", "e", "b"];
  assert.deepEqual(filesOf(files, "1/3"), ["a", "d"]);
  assert.deepEqual(filesOf(files, "2/3"), ["b", "e"]);
  assert.deepEqual(filesOf(files, "3/3"), ["c"]);
  assert.deepEqual(filesOf(files, undefined), files);
});

test("refuses a part that is none, because its files would run nowhere", () => {
  for (const part of ["", "4/3", "0/3", "1", "1/3 ", "/3", "a/b"]) {
    assert.throws(
      () => filesOf(["a"], part),
      { message: /^DATABASE_PART is ".*"\. Write which part of how many/u },
      part,
    );
  }
});
