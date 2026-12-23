import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkIgnoredFiles } from "./files.ts";

test("refuses a file in git that .gitignore names, and no other file", (context) => {
  const folder = mkdtempSync(join(tmpdir(), "ignored-"));
  context.after(() => rmSync(folder, { recursive: true }));
  const git = (...args: string[]) => execFileSync("git", ["-C", folder, ...args], { stdio: "pipe" });
  git("init", "--quiet");
  writeFileSync(join(folder, ".gitignore"), "*.log\n");
  for (const file of ["kept.ts", "hidden.log", "local.log"]) {
    writeFileSync(join(folder, file), "");
  }
  git("add", "--force", ".gitignore", "kept.ts", "hidden.log");
  const { problems } = checkIgnoredFiles(folder);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /^hidden\.log: .*git rm --cached hidden\.log$/);
});
