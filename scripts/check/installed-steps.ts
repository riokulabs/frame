// The steps of `check` that load or start installed packages. index.ts loads this file only after the age step has passed.
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { checkReference } from "../reference/reference.ts";
import { checkDuplicates } from "./duplicates/duplicates.ts";
import { checkExamples } from "./examples/examples.ts";
import { readFiles, repositoryFiles } from "./files.ts";
import { comparisonSettings } from "./imports/comparison.ts";
import { checkImports } from "./imports/imports.ts";
import { serverTestSettings } from "./imports/in-servers.ts";
import { checkLayout } from "./layout/layout.ts";
import { checkOutsidePackages } from "./outside-packages/outside-packages.ts";
import { linterArguments, readLinterReport } from "./readable-code/linter-report.ts";
import { checkReadableCode } from "./readable-code/readable-code.ts";
import { unfinished } from "./readable-code/unfinished.ts";
import type { Result } from "./result.ts";
import { isCode } from "./source.ts";
import { checkGuards, checkHiddenTests, checkTestFiles, checkTestRun, runByCi } from "./test-files/test-files.ts";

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

export function testFiles(): Result {
  const files = repositoryFiles(root);
  const scripts: Record<string, string> = readJson("package.json").scripts;
  const { test = "", "test:container": containers = "" } = scripts;
  const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const databases = runByCi("test:db", scripts["test:db"] ?? "", workflow);
  const servers = runByCi("test:servers", scripts["test:servers"] ?? "", workflow);
  const { problems, note } = checkTestFiles(files, test, containers, databases, servers);
  const code = readFiles(root, files.filter(isCode));
  return {
    problems: [
      ...problems,
      ...checkHiddenTests(code, `${test} ${containers} ${databases} ${servers}`),
      ...checkGuards(code, containers),
    ],
    note,
  };
}

/**
 * The code, the settings of the root and of each package, and what else a package needs. And those of the two folders that
 * are installed on their own.
 */
const codeAndSettings = () =>
  repositoryFiles(root).filter(
    (file) =>
      isCode(file) ||
      [...comparisonSettings, ...serverTestSettings].includes(file) ||
      /^(?:package\.json|tsconfig\.base\.json|(?:packages|apps)\/.*(?:package\.json|tsconfig\.json|README\.md))$/u.test(
        file,
      ),
  );

export const layout = () => checkLayout(readFiles(root, codeAndSettings()), repositoryFiles(root));

export const imports = () => checkImports(readFiles(root, codeAndSettings()), readJson("identity.json").scope);

export function outsidePackages(): Result {
  // The built types are not in git.
  const types = globSync("packages/*/*/dist/**/*.d.{ts,mts,cts}", { cwd: root });
  return checkOutsidePackages(readFiles(root, [...codeAndSettings(), ...types]), readJson("identity.json").scope);
}

const bin = (name: string) => join(root, "node_modules/.bin", name);

export const duplicateCode = () => checkDuplicates(root);

export const lint = () =>
  run(
    bin("biome"),
    // Without what is only information: with it, nobody finds the one line that counts.
    ["ci", "--error-on-warnings", "--diagnostic-level=warn", "--colors=off"],
    "Most of this is fixed by: node --run fix",
  );

/** What the linter calls too long or too complicated is only information for it. Here it becomes a hint or a problem. */
export const readableCode = () =>
  run(bin("biome"), linterArguments, "The linter has to run through before the code can be checked.", (output) =>
    checkReadableCode(
      readFiles(root, repositoryFiles(root).filter(isCode)),
      readLinterReport(output, root),
      unfinished,
    ),
  );

export const build = () =>
  run(process.execPath, ["scripts/build.ts"], "Fix the errors above in packages/, then: node --run build");

/** The pages that are made from the code. They read what was just built. */
export const reference = () => checkReference(root);

export const types = () =>
  run(bin("tsc"), ["--project", "tsconfig.json"], "Fix the type errors above in the scripts and tests.");

export const examples = () => checkExamples(root, repositoryFiles(root), readJson("identity.json").command);

const fixTests = "Fix the failing tests above. Run them with: node --run test";
/** They look whether CI runs every part. A part that is missing cannot say so itself, so they run apart from the parts. */
const testsOfWorkflow = "scripts/check/reviews/reviews.test.ts";

/** In CI, `TESTS_BESIDE` says that all tests run in parts on other machines at the same time. */
export function tests(env = process.env): Result {
  if (env["TESTS_BESIDE"] !== "true") {
    return run(process.execPath, ["--run", "test"], fixTests, checkTestRun);
  }
  const { problems, note } = run(process.execPath, ["--test", testsOfWorkflow], fixTests, checkTestRun);
  return { problems, note: `${note}. The others run in parts beside this` };
}

/** `part` is such as `2/3`. Node.js gives each file to one part, and refuses a part that is none. */
export function partOfTests(part: string | undefined): Result {
  if (part === undefined) {
    return { problems: ["TEST_PART is missing. Write which part of how many, such as 2/3."], note: "" };
  }
  const patterns = [...readJson("package.json").scripts.test.matchAll(/"([^"]+)"/gu)].map(([, pattern]) => pattern);
  return run(process.execPath, ["--test", `--test-shard=${part}`, ...patterns], fixTests, checkTestRun);
}
