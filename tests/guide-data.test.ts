// Follows docs/guides/describe-your-data.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { exec } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const page = await readFile(join(root, "docs/guides/describe-your-data.md"), "utf8");
const example = join(import.meta.dirname, "fixtures/guide-data");

/** Each code block. The file is the one that the line above it names. */
const blocks = [...page.matchAll(/^```(\w+)\n(.*?)^```$/gmsu)].map(({ index, 1: language = "", 2: content = "" }) => ({
  file: /\n`([^`\n]+)`:\n\n$/u.exec(page.slice(0, index))?.[1],
  language,
  content,
}));

test("the page shows each file of the example as it is, and ends with them", async () => {
  assert.equal(page.split("```").length - 1, 2 * blocks.length);
  const entries = await readdir(example, { recursive: true, withFileTypes: true });
  const paths = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  const real = await Promise.all(
    paths.map(async (path) => [path.slice(example.length + 1), await readFile(path, "utf8")]),
  );
  const shown = blocks.flatMap(({ file, content }) => (file === undefined ? [] : [[file, content]]));
  assert.deepEqual(Object.fromEntries(shown), Object.fromEntries(real));
  assert.deepEqual(Object.fromEntries(shown.toReversed()), Object.fromEntries(real));
});

/** What a reader does before the first file. It needs the network, so it is compared and not run. */
const { packageManager } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const preparation = `git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes ${packageManager} install
node --run build
mkdir help-desk
cd help-desk
`;

/** The output as a reader sees it: errors and the rest in one order. */
function runIn(app: string, command: string): Promise<{ output: string; exitCode: number }> {
  return new Promise((resolve) => {
    const child = exec(`${command.trimEnd()} 2>&1`, { cwd: app, timeout: 20_000 }, (_error, output) => {
      resolve({ output, exitCode: child.exitCode ?? -1 });
    });
  });
}

test("each command of the page gives what the page shows", async (t) => {
  // As the page leaves it: a folder in a clone of this repository, which finds the packages there.
  const clone = await mkdtemp(join(tmpdir(), "guide-data-"));
  t.after(() => rm(clone, { recursive: true }));
  await mkdir(join(clone, "node_modules"));
  await symlink(join(root, "node_modules/@unpublished"), join(clone, "node_modules/@unpublished"));
  const app = join(clone, "help-desk");

  assert.deepEqual(blocks[0], { file: undefined, language: "sh", content: preparation });
  const ends: string[] = [];
  for (const [index, { file, language, content }] of blocks.entries()) {
    if (file !== undefined) {
      await mkdir(dirname(join(app, file)), { recursive: true });
      await writeFile(join(app, file), content);
    } else if (language === "sh" && index > 0) {
      const next = blocks[index + 1];
      assert.equal(next?.language, "text", `the page shows no output of:\n${content}`);
      const { output, exitCode } = await runIn(app, content);
      assert.equal(output, next?.content);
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
    "schema.unknown_collection 1",
    "schema.personal_not_set 0",
  ]);
});
