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
const fewer =
  "Take out those that show no danger, or that another test shows as well: docs/branches/13-developer-experience/what-we-test.md";

/** `before` are the limits that the change began with. */
export function compareSize(size: Size, limits: Limits, before: Limits | undefined): Result {
  const { testLines, productLines, filesWithDatabase } = size;
  const most = Math.floor(limits.testLinesForEachProductLine * productLines);
  const problems: string[] = [];
  if (testLines > most) {
    problems.push(
      `There are ${testLines} lines of tests, and ${most} at most may be here. ${testLines - most} have to go. ${fewer}`,
    );
  }
  if (filesWithDatabase > limits.filesWithDatabase) {
    const tooMany = filesWithDatabase - limits.filesWithDatabase;
    problems.push(
      `${filesWithDatabase} test files need a database, and ${limits.filesWithDatabase} at most may be here. ${tooMany} have to go, or become tests without one. ${fewer}`,
    );
  }
  for (const name of ["testLinesForEachProductLine", "filesWithDatabase"] as const) {
    if (before !== undefined && limits[name] > before[name]) {
      problems.push(`${place}: "${name}" was ${before[name]}. It can only be lowered.`);
    }
  }
  const share = Math.ceil((testLines / productLines) * 100) / 100;
  const isLower = share < limits.testLinesForEachProductLine || filesWithDatabase < limits.filesWithDatabase;
  return {
    problems,
    note: `${share} lines for each line of the product, ${filesWithDatabase} files with a database`,
    ...(isLower &&
      problems.length === 0 && { hints: [`${place} can be lowered to ${share} and ${filesWithDatabase}.`] }),
  };
}

/** Where the change left main, so that a limit that was lowered on main since then is no problem of this change. */
function limitsBefore(root: string): Limits | undefined {
  const git = (...args: readonly string[]) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  const base = git("merge-base", "origin/main", "HEAD");
  const { status, stdout } = git("show", `${base.stdout.trim()}:${place}`);
  return base.status === 0 && status === 0 ? JSON.parse(stdout) : undefined;
}

export function checkTestSize(root: string): Result {
  const files = repositoryFiles(root).filter((file) => file.endsWith(".ts"));
  const linesOf = (some: readonly string[]) =>
    some.reduce((sum, file) => sum + (readFileSync(join(root, file), "utf8").match(/\n/gu)?.length ?? 0), 0);
  const size = {
    testLines: linesOf(files.filter(isTest)),
    productLines: linesOf(files.filter((file) => isProduct(file) && !isTest(file))),
    filesWithDatabase: files.filter((file) => file.endsWith(".db-test.ts")).length,
  };
  return compareSize(size, JSON.parse(readFileSync(join(root, place), "utf8")), limitsBefore(root));
}
