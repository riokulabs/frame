// The comparison with Payload, with files that are planted: which tests run, which types are read, and what lint accepts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { checkTestFiles } from "./test-files.ts";

const root = join(import.meta.dirname, "../../..");
const inComparison = 'node --test "tests/**/*.test.ts" "comparisons/payload/test/**/*.test.ts"';

test("accepts the code of the comparison with Payload, and counts its tests", () => {
  const files = ["data.ts", "test/data.test.ts", "with-payload/ask.ts", "README.md"];
  const paths = files.map((file) => `comparisons/payload/${file}`);
  assert.deepEqual(checkTestFiles(paths, inComparison), { problems: [], note: "1 test files" });
});

for (const file of ["data.test.ts", "with-payload/ask.test.ts", "with-payload/test/ask.test.ts"]) {
  test(`refuses a test that would not run: comparisons/payload/${file}`, () => {
    const { problems } = checkTestFiles(["tests/good.test.ts", `comparisons/payload/${file}`], inComparison);
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /: no test run reads this file\. /);
  });
}

/** A folder with the settings of this repository and these files. */
function planted(context: TestContext, files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "comparison-"));
  context.after(() => rmSync(folder, { recursive: true }));
  for (const config of [
    "package.json",
    "tsconfig.json",
    "tsconfig.base.json",
    "biome.json",
    ".editorconfig",
    ".node-version",
  ]) {
    copyFileSync(join(root, config), join(folder, config));
  }
  mkdirSync(join(folder, "scripts/check"), { recursive: true });
  copyFileSync(join(root, "scripts/check/node-version.js"), join(folder, "scripts/check/node-version.js"));
  symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
  return folder;
}
const wrongType = 'export const total: number = "one";\n';

test("the type check reads the comparison, but neither with-payload/ nor what is installed there", (context) => {
  const files = ["a.ts", "test/b.ts", "with-payload/c.ts", "node_modules/d/e.ts"];
  const folder = planted(context, Object.fromEntries(files.map((file) => [`comparisons/payload/${file}`, wrongType])));
  const { stdout } = spawnSync(join(root, "node_modules/.bin/tsc"), ["--project", ".", "--pretty", "false"], {
    cwd: folder,
    encoding: "utf8",
  });
  assert.deepEqual([...stdout.matchAll(/(\S+)\(1,14\): error TS2322/gu)].map(([, file]) => file).sort(), [
    "comparisons/payload/a.ts",
    "comparisons/payload/test/b.ts",
  ]);
});

test("a test of the comparison that fails makes the test run fail", (context) => {
  const failing = 'import { test } from "node:test";\ntest("fails", () => { throw new Error("no"); });\n';
  const folder = planted(context, { "comparisons/payload/test/a.test.ts": failing });
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const { status, stdout } = spawnSync(process.execPath, ["--run", "test"], { cwd: folder, encoding: "utf8", env });
  assert.match(stdout, /✖ fails/);
  assert.notEqual(status, 0);
});

test("lint accepts a default export in the settings of Payload, and nowhere else", (context) => {
  const text = "export default {};\n";
  const right = "comparisons/payload/with-payload/payload.config.ts";
  const wrong = [
    "comparisons/payload/a.ts",
    "comparisons/payload/with-payload/b.ts",
    "packages/core/x/src/payload.config.ts",
  ];
  const folder = planted(context, Object.fromEntries([right, ...wrong].map((file) => [file, text])));
  spawnSync("git", ["init", "--quiet", folder]);
  const { stdout, stderr } = spawnSync(
    join(root, "node_modules/.bin/biome"),
    ["lint", "--max-diagnostics=none", "--colors=off"],
    { cwd: folder, encoding: "utf8" },
  );
  const found = [...`${stdout}${stderr}`.matchAll(/^(\S+?):\d+:\d+ lint\/style\/noDefaultExport/gmu)];
  assert.deepEqual(found.map(([, file]) => file).sort(), wrong.sort());
});
