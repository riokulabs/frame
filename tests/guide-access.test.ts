// Follows docs/guides/who-may-do-what.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { filesIn, followPage, placeForApp, readGuide, runIn, shownFiles } from "./support/guide.ts";

const { blocks, unseen } = await readGuide("who-may-do-what.md");
const fixtures = join(import.meta.dirname, "fixtures");
const example = await filesIn(join(fixtures, "guide-access"));

test("the page has no code block that these tests do not see", () => {
  assert.deepEqual(unseen, []);
});

test("the page shows each file of the example as it is, first and last", () => {
  assert.deepEqual(shownFiles(blocks), { last: example, first: example });
});

test("each command of the page gives what the page shows, in the app of the page before", async (t) => {
  const app = await placeForApp(t, "help-desk");
  await cp(join(fixtures, "guide-data"), app, { recursive: true });
  assert.equal((await runIn(app, "node lock.ts")).exitCode, 0);
  assert.deepEqual(await followPage(app, blocks), [
    "Ana, read. Tom's ticket: data.not_found, Eva's ticket: data.not_found 0",
    "Ana, read. Tom's ticket: yes, Eva's ticket: yes 0",
    "Ana, read. Tom's ticket: yes, Eva's ticket: yes 0",
    "error access.invalid_rule 1",
  ]);
});
