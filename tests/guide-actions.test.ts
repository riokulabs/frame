// Follows docs/guides/write-an-action.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { filesIn, followPage, placeForApp, readGuide, runIn, shownFiles } from "./support/guide.ts";

const { blocks, unseen } = await readGuide("write-an-action.md");
const fixtures = join(import.meta.dirname, "fixtures");
const example = await filesIn(join(fixtures, "guide-actions"));

test("the page has no code block that these tests do not see", () => {
  assert.deepEqual(unseen, []);
});

test("the page shows each file of the example as it is, first and last", () => {
  assert.deepEqual(shownFiles(blocks), { last: example, first: example });
});

test("each command of the page gives what the page shows, in the app of the pages before", async (t) => {
  const app = await placeForApp(t, "help-desk");
  for (const before of ["guide-data", "guide-access"]) {
    await cp(join(fixtures, before), app, { recursive: true });
  }
  assert.equal((await runIn(app, "node lock.ts")).exitCode, 0);
  assert.deepEqual(await followPage(app, blocks), [
    "warning access.wide_child 0",
    "warning access.wide_child 0",
    "warning access.wide_child 0",
  ]);
});
