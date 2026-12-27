// The tests may only get fewer until there are as many lines of them as of the product. They once grew with every change,
// because every rule asked for more tests and nothing asked for fewer.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryFiles } from "../files.ts";
import type { Result } from "../result.ts";

export interface Limits {
  readonly testLinesForEachProductLine: number;
  /**
   * Most of the time of a whole run goes into these. Not the seconds themselves: the same tests take longer on a slow
   * machine, and then a change would be refused by chance.
   */
  readonly filesWithDatabase: number;
}
export interface Size {
  readonly testLines: number;
  readonly productLines: number;
  readonly filesWithDatabase: number;
}

const place = "scripts/check/test-size/limits.json";
const isTest = (file: string) => /(?:^|\/)tests?\/|\.test\.ts$/u.test(file);
const isProduct = (file: string) => /^packages\/[^/]+\/[^/]+\/src\//u.test(file);
const names = ["testLinesForEachProductLine", "filesWithDatabase"] as const;
/** So that the test of an urgent repair does not have to wait until another test goes. */
const room = { testLines: 300, filesWithDatabase: 3 };
const fewer =
  "Take out those that show no danger, or that another test shows as well, but never the only one for a right, another workspace, a secret, money or a migration: docs/branches/13-developer-experience/what-we-test.md";

export interface Now {
  readonly size: Size;
  readonly limits: Partial<Limits>;
}

/** `before` is where the change began. Nothing, if nobody knows that. */
export function compareSize({ size, limits }: Now, before?: Partial<Now>): Result {
  const { testLines, productLines, filesWithDatabase } = size;
  const wrong = names.filter((name) => !Number.isFinite(limits[name]));
  if (wrong.length > 0) {
    return {
      problems: wrong.map((name) => `${place}: "${name}" has to be a number. Without it there is no limit.`),
      note: "",
    };
  }
  const { testLinesForEachProductLine: most, filesWithDatabase: mostFiles } = limits as Limits;
  const mostLines = Math.floor(most * productLines);
  const problems: string[] = [];
  // Whoever takes out code of the product, and adds no test, did not make it worse.
  if (testLines > mostLines && testLines > (before?.size?.testLines ?? 0)) {
    problems.push(
      `There are ${testLines} lines of tests, and ${mostLines} at most may be here. ${testLines - mostLines} have to go. ${fewer}`,
    );
  }
  if (filesWithDatabase > mostFiles && filesWithDatabase > (before?.size?.filesWithDatabase ?? 0)) {
    const tooMany = filesWithDatabase - mostFiles;
    problems.push(
      `${filesWithDatabase} test files need a database, and ${mostFiles} at most may be here. ${tooMany} have to go, or become tests without one. ${fewer}`,
    );
  }
  for (const name of names) {
    const was = before?.limits?.[name] ?? Number.POSITIVE_INFINITY;
    if ((limits[name] ?? 0) > was) {
      problems.push(`${place}: "${name}" was ${was}. It can only be lowered.`);
    }
  }
  const shareOf = (lines: number) => Math.ceil((lines / productLines) * 1000) / 1000;
  const next = [shareOf(testLines + room.testLines), filesWithDatabase + room.filesWithDatabase] as const;
  const isLower = next[0] < most || next[1] < mostFiles;
  return {
    problems,
    note: `${shareOf(testLines)} lines for each line of the product, ${filesWithDatabase} files with a database`,
    ...(isLower &&
      problems.length === 0 && {
        hints: [
          `${place} can be lowered to ${Math.min(next[0], most)} and ${Math.min(next[1], mostFiles)}, in a pull request of its own.`,
        ],
      }),
  };
}

function sizeOf(lines: readonly (readonly [file: string, count: number])[]): Size {
  const sum = (some: typeof lines) => some.reduce((all, [, count]) => all + count, 0);
  return {
    testLines: sum(lines.filter(([file]) => isTest(file))),
    productLines: sum(lines.filter(([file]) => isProduct(file) && !isTest(file))),
    filesWithDatabase: lines.filter(([file]) => file.endsWith(".db-test.ts")).length,
  };
}

/** Where the change left main, so that what main did since then is no problem of this change. */
function sizeBefore(root: string): Partial<Now> | undefined {
  const git = (...args: readonly string[]) => {
    const { status, stdout } = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1024 ** 3 });
    return status === 0 ? stdout : undefined;
  };
  const base = git("merge-base", "origin/main", "HEAD")?.trim();
  const counted = base && git("grep", "-c", "-I", "-z", "", base, "--", "*.ts");
  if (!base || !counted) {
    return undefined;
  }
  const lines = counted
    .trimEnd()
    .split("\n")
    .map((line) => line.slice(base.length + 1).split("\0"))
    .map(([file = "", count]) => [file, Number(count)] as const);
  const limits = git("show", `${base}:${place}`);
  return { size: sizeOf(lines), ...(limits !== undefined && { limits: JSON.parse(limits) }) };
}

export function checkTestSize(root: string): Result {
  const files = repositoryFiles(root).filter((file) => file.endsWith(".ts"));
  const lines = files.map((file) => [file, readFileSync(join(root, file), "utf8").match(/\n/gu)?.length ?? 0] as const);
  const limits = JSON.parse(readFileSync(join(root, place), "utf8"));
  return compareSize({ size: sizeOf(lines), limits }, sizeBefore(root));
}
