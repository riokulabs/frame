// Makes sure that every code file is read by the type check, that every test file runs, and that tests did run.
import type { Result } from "./result.ts";

// The same folders as in tsconfig.json, packages/*/tsconfig.json and the "test" script in package.json.
const typeChecked = /^(?:packages\/[^/]+\/(?:src|test)|scripts|tests)\//u;
const testFolder = /^(?:packages\/[^/]+\/test|tests)\//u;
const looksLikeTest = /(?:^|[._/-])(?:tests?|spec)\.[cm]?[jt]sx?$/u;

export function checkTestFiles(files: string[]): Result {
  const problems: string[] = [];
  let tests = 0;
  for (const file of files.filter((name) => /\.[cm]?[jt]sx?$/u.test(name))) {
    const runs = file.endsWith(".test.ts") && (testFolder.test(file) || file.startsWith("scripts/"));
    const helper = testFolder.test(file) && file.includes("/helpers/") && !looksLikeTest.test(file);
    if (runs) {
      tests += 1;
    } else if (!typeChecked.test(file)) {
      problems.push(
        `${file}: the type check does not read this folder. Move the file, or add the folder to the checks.`,
      );
    } else if (looksLikeTest.test(file) || (testFolder.test(file) && !helper)) {
      problems.push(
        `${file}: no test run reads this file. End its name in ".test.ts" and put it in tests/, scripts/ or ` +
          "packages/<name>/test/. Code that tests share goes in a helpers/ folder there.",
      );
    }
  }
  if (tests === 0) {
    problems.push('There are no test files. Their names end in ".test.ts".');
  }
  return { problems, note: `${tests} test files` };
}

/** Reads the report of a test run that gave exit code 0. */
export function checkTestRun(report: string): Result {
  const count = (name: string) => Number(new RegExp(`^ℹ ${name} (\\d+)$`, "mu").exec(report)?.[1] ?? 0);
  // The runner counts a file without tests as one test that passed, with the path as its name.
  const problems = [...report.matchAll(/^✔ (\S+\.test\.ts) \(/gmu)].map(
    ([, file]) => `${file} holds no tests. Add one, or remove the file.`,
  );
  if (count("pass") === 0) {
    problems.push('No test ran. Look at the "test" script in package.json and the names of the test files.');
  }
  return { problems, note: `${count("pass")} passed, ${count("skipped")} skipped` };
}
