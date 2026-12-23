// Follows docs/guides/first-app.md from top to bottom, so that the page stays true.
import assert from "node:assert/strict";
import { exec } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const page = await readFile(join(root, "docs/guides/first-app.md"), "utf8");
const example = join(import.meta.dirname, "fixtures/guide");

/** Each code block. The file is the one that the line above it names. */
const blocks = [...page.matchAll(/^```(\w+)\n(.*?)^```$/gmsu)].map(({ index, 1: language = "", 2: content = "" }) => ({
  file: /\n`([^`\n]+)`:\n\n$/u.exec(page.slice(0, index))?.[1],
  language,
  content,
}));
const files = blocks.flatMap(({ file, content }) => (file === undefined ? [] : [{ file, content }]));

/** The page leaves out what only the linter of this repository needs. */
const withoutLintNotes = (code: string) => code.replaceAll(/^\/\/ biome-ignore .*\n/gmu, "");

test("the page has no code block that these tests do not see", () => {
  assert.equal(page.split("```").length - 1, 2 * blocks.length);
});

test("the page shows each file of the example as it is", async () => {
  const entries = await readdir(example, { recursive: true, withFileTypes: true });
  const paths = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  const real = await Promise.all(
    paths.map(async (path) => [path.slice(example.length + 1), withoutLintNotes(await readFile(path, "utf8"))]),
  );
  // A file that the page changes later counts as it is shown first.
  const shown = files.toReversed().map(({ file, content }) => [file, content]);
  assert.deepEqual(Object.fromEntries(shown), Object.fromEntries(real));
});

/** What a reader does before the first file. It needs the network, so it is compared and not run. */
const { packageManager } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const preparation = `git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes ${packageManager} install
node --run build
mkdir my-app
cd my-app
`;

/** An empty folder for the app that finds the packages as one in a clone of this repository does. */
async function emptyApp(): Promise<{ clone: string; app: string }> {
  const clone = await mkdtemp(join(tmpdir(), "guide-"));
  await mkdir(join(clone, "node_modules"));
  await symlink(join(root, "node_modules/@unpublished"), join(clone, "node_modules/@unpublished"));
  return { clone, app: join(clone, "my-app") };
}

function runIn(app: string, command: string): Promise<{ output: string; exitCode: number }> {
  const env = { ...process.env, npm_config_offline: "true", npm_config_cache: join(app, "../npm-cache") };
  return new Promise((resolve) => {
    const child = exec(command, { cwd: app, env, timeout: 20_000 }, (_error, stdout, stderr) => {
      resolve({ output: stdout + stderr, exitCode: child.exitCode ?? -1 });
    });
  });
}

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
  const { clone, app } = await emptyApp();
  t.after(() => rm(clone, { recursive: true }));
  const outputs: string[] = [];
  const locks: string[] = [];
  assert.deepEqual(blocks[0], { file: undefined, language: "sh", content: preparation });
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
