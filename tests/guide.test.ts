// Follows docs/guides/first-app.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { filesIn, placeForApp, preparationOf, readGuide, runIn } from "./support/guide.ts";

const { blocks, unseen } = await readGuide("first-app.md");

/** The page leaves out what only the linter of this repository needs. */
const withoutLintNotes = (code: string) => code.replaceAll(/^\/\/ biome-ignore .*\n/gmu, "");

test("the page has no code block that these tests do not see", () => {
  assert.deepEqual(unseen, []);
});

test("the page shows each file of the example as it is", async () => {
  const real = Object.entries(await filesIn(join(import.meta.dirname, "fixtures/guide")));
  // A file that the page changes later counts as it is shown first.
  const shown = blocks.toReversed().flatMap(({ file, content }) => (file === undefined ? [] : [[file, content]]));
  assert.deepEqual(
    Object.fromEntries(shown),
    Object.fromEntries(real.map(([path, content]) => [path, withoutLintNotes(content)])),
  );
});

/** The lines that only one of the two has. */
function differenceOf(before: string, after: string): string {
  const [old, now] = [before.split("\n"), after.split("\n")];
  const gone = old.filter((line) => !now.includes(line)).map((line) => `-${line}\n`);
  return [...gone, ...now.filter((line) => !old.includes(line)).map((line) => `+${line}\n`)].join("");
}

const lockOf = (app: string) => readFile(join(app, "plugins.lock.json"), "utf8").catch(() => "");

/** It runs until a signal, so tests/guide.container.ts runs it. */
const untilStopped = "node run.ts\n";

/** The page shows nothing that differs on each computer, such as a time or the path of a folder. So all is compared. */
test("each command of the page gives what the page shows", async (t) => {
  const app = await placeForApp(t, "my-app");
  const outputs: string[] = [];
  const locks: string[] = [];
  assert.deepEqual(blocks[0], await preparationOf("my-app"));
  for (const [index, { file, language, content }] of blocks.entries()) {
    if (file !== undefined) {
      await mkdir(dirname(join(app, file)), { recursive: true });
      await writeFile(join(app, file), content);
    } else if (content === untilStopped) {
      assert.equal(index, blocks.length - 2); // Nothing but its output comes after it.
    } else if (language === "sh" && index > 0) {
      const next = blocks[index + 1];
      const shown = next?.language === "text" ? next.content : undefined;
      const exitCode = /^[a-z]+\.[a-z_]+\n/u.test(shown ?? "") ? 1 : 0; // The output of a refusal begins with its code.
      const result = await runIn(app, content);
      assert.deepEqual({ ...result, output: shown && result.output }, { output: shown, exitCode }, result.output);
      outputs.push(shown ?? "");
      locks.push(await lockOf(app));
    } else if (language === "diff") {
      assert.equal(differenceOf(locks.at(-2) ?? "", locks.at(-1) ?? ""), content);
    } else {
      const isSeen = index === 0 || (language === "text" && blocks[index - 1]?.language === "sh");
      assert.ok(isSeen, `nothing checks this block:\n${content}`);
    }
  }
  assert.deepEqual(
    outputs.map((output) => output.split("\n")[0]),
    [
      "",
      "The app is locked.",
      "Hi Ana!",
      "Hi Ben!",
      "app.lock_mismatch",
      "The app is locked.",
      "Good morning, Ana. It is nice to see you.",
      "settings.missing",
    ],
  );
});
