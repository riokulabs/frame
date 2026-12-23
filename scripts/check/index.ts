// Everything a pull request must pass, cheapest first. CI runs the same command.
// All steps run, also after one has failed, so that one run shows every problem.
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { checkCommits, checkPullRequestText } from "./attribution.ts";
import { checkCommitFormat, checkPullRequestTitle } from "./commit-format.ts";
import { checkDuplicates } from "./duplicates.ts";
import { checkIgnoredFiles, checkLinks, readFiles, repositoryFiles } from "./files.ts";
import { checkIdentity } from "./identity.ts";
import { checkImports } from "./imports.ts";
import { checkOutsidePackages } from "./outside-packages.ts";
import { checkPackageAge } from "./package-age.ts";
import { explain, type Result } from "./result.ts";
import { isCode } from "./source.ts";
import { checkHiddenTests, checkTestFiles, checkTestRun } from "./test-files.ts";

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

const readJson = (file: string) => JSON.parse(readFileSync(join(root, file), "utf8"));

function testFiles(): Result {
  const files = repositoryFiles(root);
  const script: string = readJson("package.json").scripts.test;
  const { problems, note } = checkTestFiles(files, script);
  return { problems: [...problems, ...checkHiddenTests(readFiles(root, files.filter(isCode)), script)], note };
}

function imports(): Result {
  const files = repositoryFiles(root).filter(
    (file) => isCode(file) || /^(?:package|tsconfig\.base|packages\/[^/]+\/(?:package|tsconfig))\.json$/u.test(file),
  );
  return checkImports(readFiles(root, files), readJson("identity.json").scope);
}

function outsidePackages(): Result {
  const files = repositoryFiles(root).filter(
    (file) => isCode(file) || /^(?:packages\/[^/]+\/)?package\.json$/u.test(file),
  );
  // The built types are not in git.
  const types = globSync("packages/*/dist/**/*.d.{ts,mts,cts}", { cwd: root });
  return checkOutsidePackages(readFiles(root, [...files, ...types]), readJson("identity.json").scope);
}

const bin = (name: string) => join(root, "node_modules/.bin", name);

const steps: [name: string, step: () => Result | Promise<Result>][] = [
  ["commit messages", () => checkCommits(root)],
  ["pull request text", () => checkPullRequestText(process.env)],
  ["commit format", () => checkCommitFormat(root)],
  ["pull request title", () => checkPullRequestTitle(root, process.env)],
  ["names", () => checkIdentity(root)],
  ["ignored files", () => checkIgnoredFiles(root)],
  ["links", () => checkLinks(root)],
  ["test files", testFiles],
  // Before every step that starts an installed package.
  ["package age", () => checkPackageAge(root)],
  ["imports", imports],
  ["duplicate code", () => checkDuplicates(root)],
  [
    "lint",
    () => run(bin("biome"), ["ci", "--error-on-warnings", "--colors=off"], "Most of this is fixed by: node --run fix"),
  ],
  [
    "build",
    () => run(process.execPath, ["scripts/build.ts"], "Fix the errors above in packages/, then: node --run build"),
  ],
  // After the build, because it reads the types that each package publishes.
  ["outside packages", outsidePackages],
  [
    "types",
    () => run(bin("tsc"), ["--project", "tsconfig.json"], "Fix the type errors above in the scripts and tests."),
  ],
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
  const start = performance.now();
  let result: Result;
  try {
    result = await step();
  } catch (error) {
    result = { problems: [explain(error)], note: "" };
  }
  const { problems, note } = result;
  const time = `${((performance.now() - start) / 1000).toFixed(1)} s`;
  console.log(`${problems.length === 0 ? "ok    " : "FAILED"} ${name} (${note === "" ? "" : `${note}, `}${time})`);
  for (const problem of problems) {
    console.log(problem.replace(/^/gmu, "       "));
  }
  if (problems.length > 0) {
    failed.push(name);
  }
}

console.log(failed.length === 0 ? "\ncheck passed" : `\ncheck FAILED: ${failed.join(", ")}`);
process.exitCode = failed.length === 0 ? 0 : 1;
