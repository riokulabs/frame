// Runs the whole check on a small repository, with stand-ins for the installed programs that write a file when they run.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";

const root = join(import.meta.dirname, "../..");
const integrity = "resolution: {integrity: sha512-AAAA==}";
const lock = (resolution: string) => `lockfileVersion: '9.0'\n\npackages:\n\n  a@1.0.0:\n    ${resolution}\n`;

/** `published` is the day on which every package was published. The real registry is not asked. */
function runCheck(context: TestContext, resolution: string, published: string, typescript: boolean) {
  const folder = mkdtempSync(join(tmpdir(), "whole-check-"));
  context.after(() => rmSync(folder, { recursive: true }));
  for (const file of ["scripts", "README.md", ".npmrc", "pnpm-workspace.yaml", "identity.json", ".jscpd.json"]) {
    cpSync(join(root, file), join(folder, file), { recursive: true });
  }
  const ran = join(folder, "node_modules/ran");
  const program = `#!/bin/sh\necho "$0" >> "${ran}"\nexit 1\n`;
  const files = {
    ".gitignore": "node_modules/\n",
    "packages/README": "",
    "package.json": '{ "type": "module", "packageManager": "pnpm@12.29.0", "scripts": { "test": "exit 0" } }\n',
    "pnpm-lock.yaml": lock(resolution),
    "node_modules/registry.mjs": `const time = { "1.0.0": "${published}", "12.29.0": "${published}" };
globalThis.fetch = async () => Response.json({ time });\n`,
    "node_modules/.bin/biome": program,
    "node_modules/.bin/jscpd": program,
    "node_modules/.bin/tsc": program,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
  for (const name of ["biome", "jscpd", "tsc"]) {
    chmodSync(join(folder, "node_modules/.bin", name), 0o755);
  }
  if (typescript) {
    symlinkSync(join(root, "node_modules/typescript"), join(folder, "node_modules/typescript"));
  }
  const person = ["-c", "user.name=Ada", "-c", "user.email=ada@example.invalid", "-c", "commit.gpgsign=false"];
  for (const args of [
    ["init", "--quiet"],
    ["add", "--all"],
    [...person, "commit", "--quiet", "-m", "feat: a"],
  ]) {
    execFileSync("git", ["-C", folder, "-c", "core.hooksPath=/dev/null", ...args], { stdio: "pipe" });
  }
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--import", join(folder, "node_modules/registry.mjs"), "scripts/check/index.ts"],
    { cwd: folder, encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "" } },
  );
  return { status, output: `${stdout}${stderr}`, ran: existsSync(ran) };
}

const old = "2020-01-01T00:00:00Z";
const later = ["test files", "imports", "duplicate code", "lint", "build", "outside packages", "types", "tests"];

// `typescript` is not installed in these cases, so loading it would end the check with another last line.
for (const [name, resolution, published, reason] of [
  ["from another address", "resolution: {tarball: https://example.invalid/a.tgz}", old, /outside the registry/],
  ["that is too young", integrity, new Date().toISOString(), /a@1\.0\.0 was published on .*, less than 7 days ago/],
] as const) {
  test(`a package ${name} stops the check before anything installed runs`, (context) => {
    const { status, output, ran } = runCheck(context, resolution, published, false);
    assert.equal(status, 1);
    assert.equal(ran, false);
    assert.match(output, reason);
    assert.ok(output.includes(`Not run, because they start installed packages: ${later.join(", ")}.`), output);
    assert.ok(output.endsWith("\ncheck FAILED: package age\n"), output);
  });
}

test("any other failure stops nothing: every step runs", (context) => {
  const { status, output, ran } = runCheck(context, integrity, old, true);
  assert.equal(status, 1);
  assert.equal(ran, true);
  assert.match(output, /^FAILED lint /mu);
  for (const name of later) {
    assert.match(output, new RegExp(`^(?:ok {4}|FAILED) ${name} \\(`, "mu"));
  }
  assert.doesNotMatch(output, /Not run/);
});

test("says what to do when the packages are not installed", (context) => {
  const { status, output } = runCheck(context, integrity, old, false);
  assert.equal(status, 1);
  assert.match(output, /Run the install command from the README/);
  assert.ok(output.endsWith("\ncheck FAILED: installed packages\n"), output);
});
