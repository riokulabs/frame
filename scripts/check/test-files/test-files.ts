// Makes sure that every code file is read by the type check, that every test file runs, and that tests did run.
import { matchesGlob } from "node:path";
import type { Result } from "../result.ts";
import { isCode, readImports } from "../source.ts";

// The same folders as in tsconfig.json and packages/*/*/tsconfig.json, the examples, each with settings of its own, and
// the comparisons. The types of the code that needs their packages are checked where those are installed.
const typeChecked =
  /^(?:packages\/[^/]+\/[^/]+\/(?:src|test)|scripts|tests|examples\/[^/]+|comparisons\/(?:payload|fastify-and-nestjs))\//u;
const looksLikeTest = /\.(?:tests?|spec)\.[^/]*$|[/_-](?:tests?|spec)\.[cm]?[jt]sx?$/iu;

const looksLikeContainerTest = /\.container\.[cm]?[jt]sx?$/iu;
const guard = 'import "../scripts/check/containers/in-container.ts";';

// What a file can define a test with.
const definesTests = new Set([
  "test",
  "it",
  "describe",
  "suite",
  "only",
  "skip",
  "todo",
  "expectFailure",
  "default",
  "*",
]);

/** `script` is a script of package.json that runs tests. Its quoted patterns say which files run. */
function testRun(script: string): (file: string) => boolean {
  const patterns = [...script.matchAll(/"([^"]+)"/gu)].map(([, pattern = ""]) => pattern);
  return (file) => patterns.some((pattern) => matchesGlob(file, pattern));
}

/** Finds tests in files that do not run. `files` has the text of each file under its path. */
export function checkHiddenTests(files: Record<string, string>, script: string): string[] {
  const runs = testRun(script);
  return readImports(Object.fromEntries(Object.entries(files).filter(([file]) => !runs(file))))
    .filter(({ from, takes }) => from === "node:test" && takes.some((name) => definesTests.has(name)))
    .map(
      ({ file, line }) =>
        `${file}:${line}: this file can define tests, but no test run reads it (hidden test rule). End its name in ` +
        '".test.ts". If it only helps tests, take no more than it needs by name, such as "mock" or a type.',
    );
}

/**
 * Each test for a container begins with the import that refuses to go on outside of one. `containers` is the script that
 * runs them. On the first line, no comment and no other import can stand before it.
 */
export function checkGuards(files: Record<string, string>, containers: string): string[] {
  const runsInContainer = testRun(containers);
  return Object.entries(files)
    .filter(([file, text]) => runsInContainer(file) && text.split("\n", 1)[0] !== guard)
    .map(
      ([file]) => `${file}:1: the first line has to be ${guard} It keeps the test from running outside a container.`,
    );
}

/** The script, or nothing when no step of CI runs it: then its tests would lie there and never run. */
export function runByCi(name: string, script: string, workflow: string): string {
  return workflow.split("\n").some((line) => line.trim() === `run: node --run ${name}`) ? script : "";
}

/** `script` is the "test" script of package.json. The others are those for the tests that `check` does not run. */
export function checkTestFiles(files: string[], script: string, containers = "", databases = "", servers = ""): Result {
  const runs = testRun(script);
  const runsInContainer = testRun(containers);
  const runsOnDatabases = testRun(databases);
  const runsInServers = testRun(servers);
  const problems: string[] = [];
  let tests = 0;
  let inContainers = 0;
  let onDatabases = 0;
  let inServers = 0;
  for (const file of files) {
    if (runs(file)) {
      tests += 1;
    } else if (looksLikeContainerTest.test(file) && (!runsInContainer(file) || /\/test-[^/]*$/u.test(file))) {
      problems.push(
        `${file}: a test for a container is tests/<name>.container.ts, and <name> does not begin with "test-". ` +
          "Elsewhere nothing runs it, or a plain `node --test` runs it without the container.",
      );
    } else if (runsInContainer(file)) {
      inContainers += 1;
    } else if (runsOnDatabases(file)) {
      onDatabases += 1;
    } else if (runsInServers(file)) {
      inServers += 1;
    } else if (file.endsWith(".db-test.ts")) {
      problems.push(
        `${file}: nothing runs this test, which needs a database. Put it in tests/ or packages/<group>/<name>/test/. ` +
          'If it is there, "test:db" is missing in package.json or as a step in .github/workflows/ci.yml.',
      );
    } else if (file.endsWith(".server-test.ts")) {
      problems.push(
        `${file}: nothing runs this test, which needs another server. Put it in tests/servers/. ` +
          'If it is there, "test:servers" is missing in package.json or as a step in .github/workflows/ci.yml.',
      );
    } else if (looksLikeTest.test(file)) {
      problems.push(
        `${file}: no test run reads this file. End its name in ".test.ts" and put it in tests/, scripts/ or ` +
          "packages/<group>/<name>/test/. Those of an example stand in examples/<name>/tests/. A file that is not a test " +
          "needs another name.",
      );
    } else if (isCode(file) && !typeChecked.test(file)) {
      problems.push(
        `${file}: the type check does not read this folder. Move the file, or add the folder to the checks.`,
      );
    }
  }
  if (tests === 0) {
    problems.push('There are no test files. Their names end in ".test.ts".');
  }
  const others = [
    ...(inContainers === 0 ? [] : [`, and ${inContainers} that only test:container runs`]),
    ...(onDatabases === 0 ? [] : [`, and ${onDatabases} that only test:db runs`]),
    ...(inServers === 0 ? [] : [`, and ${inServers} that only test:servers runs`]),
  ];
  return { problems, note: `${tests} test files${others.join("")}` };
}

/** Reads the report of a test run that gave exit code 0. */
export function checkTestRun(report: string): Result {
  const count = (name: string) => Number(new RegExp(`^ℹ ${name} (\\d+)$`, "mu").exec(report)?.[1] ?? 0);
  // The runner counts a file without tests as one test that passed, with the path as its name.
  const problems = [...report.matchAll(/^✔ (\S+\.(?:test|container)\.ts) \(/gmu)].map(
    ([, file]) => `${file} holds no tests. Add one, or remove the file.`,
  );
  if (count("pass") === 0) {
    problems.push('No test ran. Look at the "test" script in package.json and the names of the test files.');
  }
  return { problems, note: `${count("pass")} passed, ${count("skipped")} skipped` };
}
