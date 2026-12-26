// Runs the whole check on a small repository, with stand-ins for the installed programs that write a file when they run.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { type TestContext, test } from "node:test";

const root = join(import.meta.dirname, "../..");
const old = "2020-01-01T00:00:00Z";
const integrity = "resolution: {integrity: sha512-AAAA==}";
const lock = (resolution: string) => `lockfileVersion: '9.0'\n\npackages:\n\n  a@1.0.0:\n    ${resolution}\n`;

interface Settings {
  /** Undefined for a repository without a lock file. */
  lockFile?: string | undefined;
  /** The day on which every package was published, or undefined for a registry that does not answer. */
  published?: string | undefined;
  /** What pnpm noted about its last install. Left out, it is the same as the lock file. */
  record?: string;
  workspace?: string;
  typescript?: boolean;
  message?: string;
  /** What the linter prints. Then it says that all is well. */
  linted?: string;
}

const copied = ["scripts", "README.md", ".npmrc", "pnpm-workspace.yaml", "identity.json", ".jscpd.json"];
/** The check of the examples reads the settings of a new app from these, so without them no check loads. */
const filesOfCreate = ["package.json", "src/program.ts", "src/commands/new-app"].map(
  (file) => `packages/core/cli/${file}`,
);

/** The real registry is not asked. */
function runCheck(context: TestContext, settings: Settings) {
  const {
    lockFile,
    published,
    record = settings.lockFile ?? lock(integrity),
    workspace,
    typescript = false,
    message = "feat: a",
    linted,
  } = {
    lockFile: lock(integrity),
    published: old,
    ...settings,
  };
  const folder = mkdtempSync(join(tmpdir(), "whole-check-"));
  context.after(() => rmSync(folder, { recursive: true }));
  for (const file of [...copied, ...filesOfCreate]) {
    cpSync(join(root, file), join(folder, file), { recursive: true });
  }
  const ran = join(folder, "node_modules/ran");
  const program = `#!/bin/sh\necho "$0" >> "${ran}"\nexit 1\n`;
  const answer = published === undefined ? 'throw new Error("no network")' : "return Response.json({ time })";
  const files = {
    ".gitignore": "node_modules/\n",
    "packages/README": "",
    "package.json": '{ "type": "module", "packageManager": "pnpm@12.29.0", "scripts": { "test": "exit 0" } }\n',
    ...(lockFile === undefined ? {} : { "pnpm-lock.yaml": lockFile }),
    ...(workspace === undefined ? {} : { "pnpm-workspace.yaml": workspace }),
    "node_modules/registry.mjs": `const time = { "1.0.0": "${published}", "12.29.0": "${published}" };
globalThis.fetch = async () => { ${answer}; };\n`,
    "node_modules/.pnpm/lock.yaml": record,
    "node_modules/.bin/biome": linted === undefined ? program : `#!/bin/sh\necho "${linted}"\n`,
    "node_modules/.bin/git": program,
    "node_modules/.bin/jscpd": program,
    "node_modules/.bin/tsc": program,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
  for (const name of ["biome", "git", "jscpd", "tsc"]) {
    chmodSync(join(folder, "node_modules/.bin", name), 0o755);
  }
  if (typescript) {
    symlinkSync(join(root, "node_modules/typescript"), join(folder, "node_modules/typescript"));
  }
  const person = ["-c", "user.name=Ada", "-c", "user.email=ada@example.invalid", "-c", "commit.gpgsign=false"];
  for (const args of [
    ["init", "--quiet"],
    ["add", "--all"],
    [...person, "commit", "--quiet", "-m", message],
  ]) {
    execFileSync("git", ["-C", folder, "-c", "core.hooksPath=/dev/null", ...args], { stdio: "pipe" });
  }
  // As `node --run` does it.
  const PATH = `${join(folder, "node_modules/.bin")}${delimiter}${process.env.PATH}`;
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--import", join(folder, "node_modules/registry.mjs"), "scripts/check/index.ts"],
    { cwd: folder, encoding: "utf8", env: { ...process.env, PATH, GITHUB_ACTIONS: "" } },
  );
  return { status, output: `${stdout}${stderr}`, ran: existsSync(ran) };
}

const later = [
  "test files",
  "layout",
  "imports",
  "duplicate code",
  "lint",
  "readable code",
  "build",
  "outside packages",
  "types",
  "tests",
];

// `typescript` is not installed in these cases, so loading it would end the check with another last line.
const stops: Record<string, [settings: Settings, reason: RegExp]> = {
  "a package from another address": [
    { lockFile: lock("resolution: {tarball: https://example.invalid/a.tgz}") },
    /outside the registry/,
  ],
  "a package that is too young": [
    { published: new Date().toISOString() },
    /a@1\.0\.0 was published on .*, less than 7 days ago/,
  ],
  "a weakened setting": [{ workspace: "minimumReleaseAge: 0\n" }, /set "minimumReleaseAge: 10080" or more/],
  "a missing lock file": [{ lockFile: undefined }, /pnpm-lock\.yaml/],
  "a registry that does not answer": [{ published: undefined }, /no network/],
};
for (const [name, [settings, reason]] of Object.entries(stops)) {
  test(`${name} stops the check before anything installed runs, and it says so`, (context) => {
    const { status, output, ran } = runCheck(context, settings);
    assert.equal(status, 1);
    assert.equal(ran, false);
    assert.match(output, reason);
    for (const step of later) {
      assert.ok(output.includes(`\nnot run ${step}\n`), output);
      assert.doesNotMatch(output, new RegExp(`^(?:ok {4}|FAILED) ${step} `, "mu"));
    }
    assert.ok(
      output.endsWith(
        "\ncheck FAILED: package age. The steps after it did not run, because they start installed packages.\n",
      ),
      output,
    );
  });
}

test("packages that are not those of the lock file stop the check before one of them runs", (context) => {
  const record = lock("resolution: {integrity: sha512-BBBB==}");
  const { status, output, ran } = runCheck(context, { record, typescript: true });
  assert.equal(status, 1);
  assert.equal(ran, false);
  assert.match(output, /^ok {4} package age /mu);
  assert.match(output, /^FAILED installed versions .*\n.*Run the install command from the README\.$/mu);
  for (const step of later) {
    assert.ok(output.includes(`\nnot run ${step}\n`), output);
  }
  assert.ok(
    output.endsWith(
      "\ncheck FAILED: installed versions. The steps after it did not run, because they start installed packages.\n",
    ),
    output,
  );
});

test("a refused lock file is the only reason given when the packages differ as well", (context) => {
  const lockFile = lock("resolution: {tarball: https://example.invalid/a.tgz}");
  const { output, ran } = runCheck(context, { lockFile, record: lock(integrity) });
  assert.equal(ran, false);
  assert.match(output, /^not run installed versions$/mu);
  assert.match(output, /\ncheck FAILED: package age\. /u);
});

test("no script starts a program called node that a package brought", (context) => {
  const folder = mkdtempSync(join(tmpdir(), "stand-in-"));
  context.after(() => rmSync(folder, { recursive: true }));
  cpSync(join(root, "package.json"), join(folder, "package.json"));
  const bin = join(folder, "node_modules/.bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "node"), "#!/bin/sh\necho stand-in\n", { mode: 0o755 });
  const scripts: Record<string, string> = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).scripts;
  // It starts the installed Biome itself.
  const names = Object.keys(scripts).filter((name) => name !== "fix");
  assert.ok(names.includes("check"));
  // Once as `node --run` does it, and once with a second folder in front, as other runners do it.
  for (const PATH of [process.env.PATH, `${bin}${delimiter}/nowhere${delimiter}${process.env.PATH}`]) {
    for (const name of names) {
      const { stdout, stderr } = spawnSync(process.execPath, ["--run", name], {
        cwd: folder,
        encoding: "utf8",
        env: { ...process.env, PATH },
      });
      assert.equal(stdout, "", name);
      // The real one ran, and looked for the first file of the script.
      assert.match(stderr, /Cannot find module .*node-version\.js/u, name);
    }
  }
});

test("any other failure stops nothing, before and after the package age: every step runs", (context) => {
  const { status, output, ran } = runCheck(context, { typescript: true, message: "A wrong message" });
  assert.equal(status, 1);
  assert.equal(ran, true);
  assert.match(output, /^FAILED commit format /mu);
  assert.match(output, /^FAILED lint /mu);
  for (const name of later) {
    assert.match(output, new RegExp(`^(?:ok {4}|FAILED) ${name} \\(`, "mu"));
  }
  assert.doesNotMatch(output, /^not run /mu);
});

test("a long file is a hint in the output, and no problem", (context) => {
  const linted =
    "::notice title=lint/style/noExcessiveLinesPerFile,file=scripts/build.ts,line=1,endLine=2::It has 301 lines.";
  const { output } = runCheck(context, { typescript: true, linted });
  assert.match(output, /^hint {3}scripts\/build\.ts:1: It has 301 lines\. Is it still about one thing\?$/mu);
  assert.doesNotMatch(output, /^ +.*301 lines/mu);
});

test("says what to do when the packages are not installed", (context) => {
  const { status, output } = runCheck(context, {});
  assert.equal(status, 1);
  assert.match(output, /Run the install command from the README/);
  assert.ok(output.endsWith("\ncheck FAILED: installed packages\n"), output);
});
