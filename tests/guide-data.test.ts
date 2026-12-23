// Follows docs/guides/describe-your-data.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { filesIn, placeForApp, preparationOf, readGuide, runIn } from "./support/guide.ts";

const { blocks, unseen } = await readGuide("describe-your-data.md");
const example = await filesIn(join(import.meta.dirname, "fixtures/guide-data"));

test("the page has no code block that these tests do not see", () => {
  assert.deepEqual(unseen, []);
});

test("the page shows each file of the example as it is, first and last", () => {
  const shown = blocks.flatMap(({ file, content }) => (file === undefined ? [] : [[file, content]]));
  assert.deepEqual(Object.fromEntries(shown), example);
  assert.deepEqual(Object.fromEntries(shown.toReversed()), example);
});

test("each command of the page gives what the page shows, and the check writes nothing", async (t) => {
  const app = await placeForApp(t, "help-desk");
  const ends: string[] = [];
  assert.deepEqual(blocks[0], await preparationOf("help-desk"));
  for (const [index, { file, language, content }] of blocks.entries()) {
    if (file !== undefined) {
      await mkdir(dirname(join(app, file)), { recursive: true });
      await writeFile(join(app, file), content);
    } else if (language === "sh" && index > 0) {
      const before = await filesIn(app);
      const { output, exitCode } = await runIn(app, content);
      const next = blocks[index + 1];
      assert.deepEqual({ language: next?.language, content: next?.content }, { language: "text", content: output });
      if (content !== "node lock.ts\n") {
        assert.deepEqual(await filesIn(app), before);
      }
      ends.push(`${output.split("\n")[0]} ${exitCode}`);
    } else {
      const isSeen = index === 0 || (language === "text" && blocks[index - 1]?.language === "sh");
      assert.ok(isSeen, `nothing checks this block:\n${content}`);
    }
  }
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
