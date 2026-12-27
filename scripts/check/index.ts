// Everything a pull request must pass, cheapest first. CI runs the same command.
// All steps run, also after one has failed, so that one run shows every problem. The exceptions are the age of the
// packages and whether they are the ones of the lock file: when one fails, nothing that is installed may run.
import { delimiter, join } from "node:path";
import { checkCommits, checkPullRequestText } from "./attribution/attribution.ts";
import { checkCommitFormat, checkPullRequestTitle } from "./commit-format/commit-format.ts";
import { checkIgnoredFiles, checkLinks } from "./git-files/git-files.ts";
import { checkIdentity } from "./identity/identity.ts";
import { checkInstalledVersions } from "./installed-versions.ts";
import { checkPackageAge } from "./package-age/package-age.ts";
import { explain, type Result } from "./result.ts";
import { checkTestSize } from "./test-size/test-size.ts";

const root = join(import.meta.dirname, "../..");

// `node --run` looks for programs in node_modules/.bin first, so a package could bring its own `git`. Installed programs
// are started by their full path.
process.env.PATH = (process.env.PATH ?? "")
  .split(delimiter)
  .filter((folder) => !/(?:^|[\\/])node_modules[\\/]\.bin[\\/]*$/u.test(folder))
  .join(delimiter);

// These, and every file that they import, use only Node.js and git.
const steps: [name: string, step: () => Result | Promise<Result>][] = [
  ["commit messages", () => checkCommits(root)],
  ["pull request text", () => checkPullRequestText(process.env)],
  ["commit format", () => checkCommitFormat(root)],
  ["pull request title", () => checkPullRequestTitle(root, process.env)],
  ["names", () => checkIdentity(root)],
  ["ignored files", () => checkIgnoredFiles(root)],
  ["links", () => checkLinks(root)],
  ["package age", () => checkPackageAge(root)],
];

type InstalledSteps = typeof import("./installed-steps.ts");
const installedSteps: [name: string, step: (installed: InstalledSteps) => Result | Promise<Result>][] = [
  ["test files", (installed) => installed.testFiles()],
  ["size of the tests", () => checkTestSize(root)],
  ["layout", (installed) => installed.layout()],
  ["imports", (installed) => installed.imports()],
  ["duplicate code", (installed) => installed.duplicateCode()],
  ["lint", (installed) => installed.lint()],
  ["readable code", (installed) => installed.readableCode()],
  ["build", (installed) => installed.build()],
  // After the build, because it reads the types that each package publishes.
  ["outside packages", (installed) => installed.outsidePackages()],
  ["reference", (installed) => installed.reference()],
  ["types", (installed) => installed.types()],
  ["examples", (installed) => installed.examples()],
  ["tests", (installed) => installed.tests()],
];

const failed: string[] = [];

async function runStep(name: string, step: () => Result | Promise<Result>) {
  const start = performance.now();
  let result: Result;
  try {
    result = await step();
  } catch (error) {
    result = { problems: [explain(error)], note: "" };
  }
  const { problems, note, hints = [] } = result;
  const time = `${((performance.now() - start) / 1000).toFixed(1)} s`;
  console.log(`${problems.length === 0 ? "ok    " : "FAILED"} ${name} (${note === "" ? "" : `${note}, `}${time})`);
  for (const problem of problems) {
    console.log(problem.replace(/^/gmu, "       "));
  }
  for (const hint of hints) {
    console.log(`hint   ${hint}`);
  }
  if (problems.length > 0) {
    failed.push(name);
  }
}

for (const [name, step] of steps) {
  await runStep(name, step);
}
// Only for a lock file that was accepted. A refused one is the reason that counts.
if (failed.includes("package age")) {
  console.log("not run installed versions");
} else {
  await runStep("installed versions", () => checkInstalledVersions(root));
}
const reason = ["package age", "installed versions"].find((name) => failed.includes(name));
if (reason !== undefined) {
  for (const [name] of installedSteps) {
    console.log(`not run ${name}`);
  }
} else {
  let installed: InstalledSteps | undefined;
  try {
    installed = await import("./installed-steps.ts");
  } catch (error) {
    const problem = `cannot load the checks: ${explain(error)}. Run the install command from the README.`;
    await runStep("installed packages", () => ({ problems: [problem], note: "" }));
  }
  if (installed !== undefined) {
    for (const [name, step] of installedSteps) {
      await runStep(name, () => step(installed));
    }
  }
}

const stopped = reason === undefined ? "" : ". The steps after it did not run, because they start installed packages.";
console.log(failed.length === 0 ? "\ncheck passed" : `\ncheck FAILED: ${failed.join(", ")}${stopped}`);
process.exitCode = failed.length === 0 ? 0 : 1;
