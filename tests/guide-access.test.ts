// Follows docs/guides/who-may-do-what.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { filesIn, readGuide, shownFiles } from "./support/guide.ts";

const { blocks, unseen } = await readGuide("who-may-do-what.md");
const fixtures = join(import.meta.dirname, "fixtures");
const example = await filesIn(join(fixtures, "guide-access"));

test("the page has no code block that these tests do not see", () => {
  assert.deepEqual(unseen, []);
});

test("the page shows each file of the example as it is, first and last", () => {
  assert.deepEqual(shownFiles(blocks), { last: example, first: example });
});
