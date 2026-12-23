// Everything a pull request must pass, cheapest first. CI runs the same command.
// All steps run, also after one has failed, so that one run shows every problem.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { checkCommits, checkPullRequestText } from "./attribution.ts";
import { repositoryFiles } from "./files.ts";
import { checkIdentity } from "./identity.ts";
import { checkPackageAge } from "./package-age.ts";
import { explain, type Result } from "./result.ts";
import { checkTestFiles, checkTestRun } from "./test-files.ts";

const root = join(import.meta.dirname, "../..");

// The test runner ends with a list of the failed tests. That part is enough.
const shorten = (output: string) => output.slice(Math.max(0, output.lastIndexOf("✖ failing tests:")));

function run(command: string, args: string[], howToFix: string, passed?: (output: string) => Result): Result {
  const { status, error, stdout, stderr } = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
  });
  if (error !== undefined) {
    return {
      problems: [`cannot start ${command}: ${error.message}. Run the install command from the README.`],
      note: "",
    };
  }
  return status === 0
    ? (passed?.(stripVTControlCharacters(stdout)) ?? { problems: [], note: "" })
    : { problems: [shorten(`${stdout}${stderr}`).trim(), howToFix], note: "" };
}

const testScript = (): string => JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.test;

const bin = (name: string) => join(root, "node_modules/.bin", name);

const steps: [name: string, step: () => Result | Promise<Result>][] = [
  ["commit messages", () => checkCommits(root)],
  ["pull request text", () => checkPullRequestText(process.env)],
  ["names", () => checkIdentity(root)],
  ["test files", () => checkTestFiles(repositoryFiles(root), testScript())],
  [
    "lint",
    () => run(bin("biome"), ["ci", "--error-on-warnings", "--colors=off"], "Most of this is fixed by: node --run fix"),
  ],
  [
    "build",
    () => run(process.execPath, ["scripts/build.ts"], "Fix the errors above in packages/, then: node --run build"),
  ],
  [
    "types",
    () => run(bin("tsc"), ["--project", "tsconfig.json"], "Fix the type errors above in the scripts and tests."),
  ],
  ["package age", () => checkPackageAge(root)],
  [
    "tests",
    () =>
      run(
        process.execPath,
        ["--run", "test"],
        "Fix the failing tests above. Run them with: node --run test",
        checkTestRun,
      ),
  ],
];

const failed: string[] = [];
for (const [name, step] of steps) {
  let result: Result;
  try {
    result = await step();
  } catch (error) {
    result = { problems: [explain(error)], note: "" };
  }
  const { problems, note } = result;
  console.log(`${problems.length === 0 ? "ok    " : "FAILED"} ${name}${note === "" ? "" : ` (${note})`}`);
  for (const problem of problems) {
    console.log(problem.replace(/^/gmu, "       "));
  }
  if (problems.length > 0) {
    failed.push(name);
  }
}

console.log(failed.length === 0 ? "\ncheck passed" : `\ncheck FAILED: ${failed.join(", ")}`);
process.exitCode = failed.length === 0 ? 0 : 1;
