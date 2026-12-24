// Follows docs/guides/plugin-rights.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { filesIn, followPage, placeForApp, readGuide, shownFiles, withoutLintNotes } from "./support/guide.ts";

const { blocks, unseen } = await readGuide("plugin-rights.md");
const fixtures = join(import.meta.dirname, "fixtures");

test("the page has no code block that these tests do not see", () => {
  assert.deepEqual(unseen, []);
});

test("the page shows each file of the example as it is at the end", async () => {
  const real = Object.entries(await filesIn(join(fixtures, "guide-plugin")));
  const example = Object.fromEntries(real.map(([path, content]) => [path, withoutLintNotes(content)]));
  assert.deepEqual(shownFiles(blocks).last, example);
});

test("each command of the page gives what the page shows, in the app of the page before", async (t) => {
  const app = await placeForApp(t, "help-desk");
  await cp(join(fixtures, "guide-data"), app, { recursive: true });
  const locking = blocks.filter(({ language, content }) => language === "sh" && content.includes("node lock.ts"));
  assert.deepEqual(
    await followPage(
      app,
      blocks,
      locking.map(({ content }) => content),
    ),
    [
      "The app is locked. 0",
      "error action.write_not_allowed 1",
      "customer: create, delete, restore, update 0",
      "The app is locked. 1",
      "warning access.wide_child 0",
      "error app.lock_mismatch 1",
      "The app is locked. 0",
    ],
  );
});
