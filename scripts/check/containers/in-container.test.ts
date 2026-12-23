// The samples here only write a line. Nothing that sends a signal may run outside a container, also not to try the guard.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const folder = mkdtempSync(join(tmpdir(), "guard-"));
after(() => rmSync(folder, { recursive: true }));
const says = (name: string) =>
  `import { test } from "node:test";\nconsole.log("RAN ${name}");\ntest("${name}", () => {});\n`;
mkdirSync(join(folder, "tests"));
mkdirSync(join(folder, "scripts/check/containers"), { recursive: true });
copyFileSync(join(import.meta.dirname, "in-container.ts"), join(folder, "scripts/check/containers/in-container.ts"));
writeFileSync(join(folder, "tests/imported.ts"), 'console.log("RAN imported");\n');
writeFileSync(
  join(folder, "tests/a.container.ts"),
  `import "../scripts/check/containers/in-container.ts";\nimport "./imported.ts";\n${says("a.container.ts")}`,
);
writeFileSync(join(folder, "tests/b.test.ts"), says("b.test.ts"));

/** Runs Node.js as somebody would type it, so without the mark of the test run that this file is part of. */
function node(...args: string[]) {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd: folder, env, encoding: "utf8" });
  return { status, output: stdout + stderr };
}

test("a plain `node --test` does not find a test for a container", () => {
  const { status, output } = node("--test");
  assert.equal(status, 0, output);
  assert.match(output, /RAN b\.test\.ts/);
  assert.doesNotMatch(output, /a\.container\.ts|imported/);
});

test("a test for a container that is run directly refuses before anything in it runs", () => {
  // As on a system without /proc. Node.js reads modules with the same function.
  const preload = `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { readFileSync } = fs;
fs.readFileSync = (path, ...rest) => readFileSync(path === "/proc/1/cmdline" ? "/absent" : path, ...rest);
syncBuiltinESMExports();`;
  for (const args of [
    ["tests/a.container.ts"],
    ["--test", "tests/a.container.ts"],
    ["tests/a.container.ts", "container-test"], // The mark counts at process 1 alone.
    ["--import", `data:text/javascript,${encodeURIComponent(preload)}`, "tests/a.container.ts"],
  ]) {
    const { status, output } = node(...args);
    assert.equal(status, 1);
    assert.match(output, /This test runs only in a container\. Start it with: node --run test:container/);
    assert.doesNotMatch(output, /RAN/);
  }
});
