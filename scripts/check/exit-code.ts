// Proves that `check` fails when a step fails. It runs the whole check on copies of the repository: one as it is, one
// with a failure in the first step, one with a failure in the last, and one with a lock file that is refused. CI runs this outside `check`, because a check
// that always passes would hide its own mistake. Nothing in `check` starts this file, so a copy does not start more.
// Each copy runs every step, but has only a few of the test files. All of them run in `check` itself.
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { mayChangeChecks } from "./affected.ts";
import { readFiles, repositoryFiles } from "./files.ts";
import { linterArguments, readLinterReport } from "./readable-code/linter-report.ts";
import { unfinishedIn } from "./readable-code/readable-code.ts";
import { isCode } from "./source.ts";

const root = join(import.meta.dirname, "../..");
const person = ["-c", "user.name=Ada", "-c", "user.email=ada@example.invalid", "-c", "commit.gpgsign=false"];

/** Leaves out the test files, except the smallest of each package, of each example, of scripts/ and of tests/: `check` wants one in each. */
function withFewTests(files: string[]): string[] {
  const isTest = (file: string) => file.endsWith(".test.ts");
  const size = (file: string) => statSync(join(root, file)).size;
  const places = Object.groupBy(
    files.filter(isTest),
    (file) => /^(?:packages\/[^/]+\/|examples\/)?[^/]+/u.exec(file)?.[0] ?? "",
  );
  const kept = Object.values(places).map((tests = []) => tests.toSorted((a, b) => size(a) - size(b))[0]);
  return files.filter((file) => !isTest(file) || kept.includes(file));
}

/** The copy has fewer tests, so there is less to clean than the list of the repository says. This is the list of the copy. */
function listForCopy(files: string[]): string {
  const biome = (options: string[], input = "") =>
    execFileSync(join(root, "node_modules/.bin/biome"), options, {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 1024 ** 3,
      stdio: "pipe",
      input,
    });
  const report = biome(linterArguments);
  const linter = readLinterReport(report, root).filter(({ file }) => files.includes(file));
  const list = unfinishedIn(readFiles(root, files.filter(isCode)), linter);
  const code = `import type { Unfinished } from "./readable-code.ts";\n\nexport const unfinished: Unfinished = ${JSON.stringify(list)};\n`;
  return biome(["format", "--stdin-file-path=unfinished.ts"], code);
}

/** Copies the history, the files as they are now with a few of the tests, and the installed tools. */
function copyRepository(folder: string) {
  execFileSync("git", ["clone", "--quiet", "--no-checkout", root, folder], { stdio: "pipe" });
  const files = withFewTests(repositoryFiles(root));
  for (const file of files) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    cpSync(join(root, file), join(folder, file));
  }
  writeFileSync(join(folder, "scripts/check/readable-code/unfinished.ts"), listForCopy(files));
  const store = join(root, "node_modules/.pnpm");
  for (const tools of globSync(["node_modules", "packages/*/*/node_modules"], { cwd: root })) {
    // The links stay as they are, so that they lead to the packages of the copy.
    cpSync(join(root, tools), join(folder, tools), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (source) => source !== store,
    });
  }
  symlinkSync(store, join(folder, "node_modules/.pnpm"));
}

const mark = "node_modules/installed-code-ran";

/** Puts programs that leave a mark in the place of all installed code that `check` loads or starts. */
function markInstalledCode(folder: string) {
  const file = JSON.stringify(join(folder, mark));
  const text = `import { writeFileSync } from "node:fs";\nwriteFileSync(${file}, "");\n`;
  const library = join(folder, "node_modules/typescript");
  rmSync(library);
  mkdirSync(library);
  writeFileSync(join(library, "index.js"), text);
  writeFileSync(
    join(library, "package.json"),
    JSON.stringify({ type: "module", exports: { ".": "./index.js", "./*": "./index.js" } }),
  );
  for (const name of ["tsc", "biome", "jscpd", "git"]) {
    const program = join(folder, "node_modules/.bin", name);
    rmSync(program, { force: true });
    writeFileSync(program, `#!/bin/sh\n: > ${file}\n`, { mode: 0o755 });
  }
}

interface Case {
  name: string;
  change: (folder: string) => void;
  passes: boolean;
  lastLine: string;
  /** CI runs the tests with `test:part`, so that has to end in the same way. */
  runsPart?: true;
}

const cases: Case[] = [
  { name: "no failure", change: () => {}, passes: true, lastLine: "check passed", runsPart: true },
  {
    name: "a failure in the first step",
    change: (folder) => {
      const message = "test: a line that is refused\n\nWritten with AI";
      execFileSync(
        "git",
        [
          "-C",
          folder,
          ...person,
          "-c",
          "core.hooksPath=/dev/null",
          "commit",
          "--quiet",
          "--allow-empty",
          "-m",
          message,
        ],
        { stdio: "pipe" },
      );
    },
    passes: false,
    lastLine: "check FAILED: commit messages",
  },
  {
    name: "a failure in the last step",
    change: (folder) =>
      writeFileSync(
        join(folder, "tests/fails.test.ts"),
        'import assert from "node:assert/strict";\nimport { test } from "node:test";\n\ntest("fails", () => assert.fail());\n',
      ),
    passes: false,
    lastLine: "check FAILED: tests",
    runsPart: true,
  },
  {
    name: "a lock file that is refused, and nothing installed runs",
    change: (folder) => {
      markInstalledCode(folder);
      const file = join(folder, "pnpm-lock.yaml");
      const lock = readFileSync(file, "utf8");
      writeFileSync(file, lock.replace(/resolution: \{.*\}/u, "resolution: {tarball: https://example.invalid/a.tgz}"));
    },
    passes: false,
    lastLine: "check FAILED: package age. The steps after it did not run, because they start installed packages.",
  },
];

async function runScript(folder: string, script: string): Promise<{ code: number | null; output: string }> {
  // The one part of one has all tests.
  const env = { ...process.env, TEST_PART: "1/1" };
  const child = spawn(process.execPath, ["--run", script], { cwd: folder, env, stdio: ["ignore", "pipe", "inherit"] });
  const closed = new Promise<number | null>((resolve, reject) => child.on("error", reject).on("close", resolve));
  const [output, code] = await Promise.all([text(child.stdout), closed]);
  return { code, output };
}

async function run({ name, change, passes, lastLine, runsPart }: Case): Promise<boolean> {
  const folder = mkdtempSync(join(tmpdir(), "check-"));
  try {
    copyRepository(folder);
    change(folder);
    const { code, output } = await runScript(folder, "check");
    const right =
      (code === 0) === passes && output.trimEnd().endsWith(`\n${lastLine}`) && !existsSync(join(folder, mark));
    console.log(`${right ? "ok    " : "FAILED"} ${name}: exit code ${code}`);
    if (!right) {
      console.log(
        `       Expected exit code ${passes ? "0" : "1"} and "${lastLine}" as the last line. Make "node --run check" pass ` +
          `first. If it does, look at the end of scripts/check/index.ts and at the "check" script in package.json.\n${output}`,
      );
    }
    if (!runsPart) {
      return right;
    }
    const part = await runScript(folder, "test:part"); // It uses the build that the check has made.
    const isPartRight = (part.code === 0) === passes && part.output.includes(passes ? "Part 1/1 passed" : "✖ fails");
    console.log(`${isPartRight ? "ok    " : "FAILED"} ${name}, in a part of the tests: exit code ${part.code}`);
    if (!isPartRight) {
      console.log(
        `       Look at the end of scripts/check/test-part.ts and at "test:part" in package.json.\n${part.output}`,
      );
    }
    return right && isPartRight;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (mayChangeChecks(root)) {
  const results = await Promise.all(cases.map(run));
  process.exitCode = results.every(Boolean) ? 0 : 1;
} else {
  console.log("Nothing changed that the check is made of. The merge queue runs this in any case.");
}
