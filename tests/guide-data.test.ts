// Follows docs/guides/describe-your-data.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { filesIn, followPage, placeForApp, preparationOf, readGuide, shownFiles } from "./support/guide.ts";

const { blocks, unseen } = await readGuide("describe-your-data.md");
const example = await filesIn(join(import.meta.dirname, "fixtures/guide-data"));

test("the page has no code block that these tests do not see", () => {
  assert.deepEqual(unseen, []);
});

test("the page shows each file of the example as it is, first and last", () => {
  assert.deepEqual(shownFiles(blocks), { last: example, first: example });
});

test("each command of the page gives what the page shows, and the check writes nothing", async (t) => {
  assert.deepEqual(blocks[0], await preparationOf("help-desk"));
  const ends = await followPage(await placeForApp(t, "help-desk"), blocks.slice(1), ["node lock.ts\n"]);
  assert.deepEqual(ends, [
    "The app is locked. 0",
    "customer: create, delete, restore, update 0",
    "customer: create, delete, restore, update 0",
    "error schema.unknown_collection 1",
    "warning schema.personal_not_set 0",
    "customer: create, delete, restore, update 0",
    "error action.forbidden_write 1",
    "The input fits. 0",
  ]);
});
