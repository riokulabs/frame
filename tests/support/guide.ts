// What the tests of the guides share: reading a page, and doing what it says.
import assert from "node:assert/strict";
import { exec } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";

const root = join(import.meta.dirname, "../..");

export interface Block {
  /** The file that the line above the block names. */
  readonly file: string | undefined;
  readonly language: string;
  readonly content: string;
}

export async function readGuide(name: string): Promise<{ blocks: Block[]; unseen: string[] }> {
  const page = await readFile(join(root, "docs/guides", name), "utf8");
  const found = [...page.matchAll(/^```(\w+)\n(.*?)^```$/gmsu)];
  const blocks = found.map(({ index, 1: language = "", 2: content = "" }) => ({
    file: /\n`([^`\n]+)`:\n\n$/u.exec(page.slice(0, index))?.[1],
    language,
    content,
  }));
  const rest = found.reduce((text, [block]) => text.replace(block, () => ""), page);
  return { blocks, unseen: rest.split("\n").filter((line) => /```|~~~|^(?: {4}|\t)/u.test(line)) };
}

/** Each file of a folder with its content. */
export async function filesIn(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const paths = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  const files = paths.map(async (path) => [path.slice(folder.length + 1), await readFile(path, "utf8")]);
  return Object.fromEntries(await Promise.all(files));
}

/** The page leaves out what only the linter of this repository needs. */
export const withoutLintNotes = (code: string) => code.replaceAll(/^\/\/ biome-ignore .*\n/gmu, "");

/** What a reader does before the first file. It needs the network, so it is compared and not run. */
export async function preparationOf(app: string): Promise<Block> {
  const { packageManager } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const content = `git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes ${packageManager} install
node --run build
mkdir ${app}
cd ${app}
`;
  return { file: undefined, language: "sh", content };
}

/** The path of an app that is not there yet. It finds the packages as one in a clone of this repository does. */
export async function placeForApp(t: TestContext, name: string): Promise<string> {
  const clone = await mkdtemp(join(tmpdir(), "guide-"));
  t.after(() => rm(clone, { recursive: true }));
  await mkdir(join(clone, "node_modules"));
  await symlink(join(root, "node_modules/@unpublished"), join(clone, "node_modules/@unpublished"));
  return join(clone, name);
}

/** The output is what a reader sees: errors and the rest, in the order in which they come. */
export function runIn(app: string, command: string): Promise<{ output: string; exitCode: number }> {
  const env = { ...process.env, npm_config_offline: "true", npm_config_cache: join(app, "../npm-cache") };
  return new Promise((resolve) => {
    const child = exec(`{ ${command.trimEnd()}\n} 2>&1`, { cwd: app, env, timeout: 20_000 }, (_error, output) => {
      resolve({ output, exitCode: child.exitCode ?? -1 });
    });
  });
}

/**
 * Writes each file and runs each command, in the order of the page, and compares each output. Gives the first line and
 * the exit code of each command. Only the commands in `writing` may change a file.
 */
export async function followPage(app: string, blocks: readonly Block[], writing: readonly string[] = []) {
  const ends: string[] = [];
  for (const [index, { file, language, content }] of blocks.entries()) {
    if (file !== undefined) {
      await mkdir(dirname(join(app, file)), { recursive: true });
      await writeFile(join(app, file), content);
    } else if (language === "sh") {
      const before = await filesIn(app);
      const { output, exitCode } = await runIn(app, content);
      const next = blocks[index + 1];
      assert.deepEqual({ language: next?.language, content: next?.content }, { language: "text", content: output });
      if (!writing.includes(content)) {
        assert.deepEqual(await filesIn(app), before);
      }
      ends.push(`${output.split("\n")[0]} ${exitCode}`);
    } else {
      const isSeen = language === "text" && blocks[index - 1]?.language === "sh";
      assert.ok(isSeen, `nothing checks this block:\n${content}`);
    }
  }
  return ends;
}

/** The last content of each file that the page shows, and the first. */
export function shownFiles(blocks: readonly Block[]) {
  const shown = blocks.flatMap(({ file, content }) => (file === undefined ? [] : [[file, content]]));
  return { last: Object.fromEntries(shown), first: Object.fromEntries(shown.toReversed()) };
}
