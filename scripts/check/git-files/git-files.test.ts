import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkIgnoredFiles, checkLinks } from "./git-files.ts";

test("refuses files in git that a .gitignore of the repository names, and no others", (context) => {
  const folder = mkdtempSync(join(tmpdir(), "ignored-"));
  context.after(() => rmSync(folder, { recursive: true }));
  const git = (...args: string[]) => execFileSync("git", ["-C", folder, ...args], { stdio: "pipe" });
  git("init", "--quiet");
  mkdirSync(join(folder, "deep"));
  const files = {
    ".gitignore": "*.log\n",
    "hidden.log": "",
    "deep/.gitignore": "*.txt\n",
    "deep/hidden.txt": "",
    "kept.txt": "",
    // Named only by the list of one person, which other computers do not have.
    "kept.md": "",
    "personal-list": "*.md\n",
  };
  for (const [file, text] of Object.entries(files)) {
    writeFileSync(join(folder, file), text);
  }
  git("config", "core.excludesFile", join(folder, "personal-list"));
  git("add", "--force", ...Object.keys(files));
  writeFileSync(join(folder, "not-in-git.log"), "");
  assert.deepEqual(
    checkIgnoredFiles(folder).problems.map((problem) => problem.split(":")[0]),
    ["deep/hidden.txt", "hidden.log"],
  );
});

test("refuses a symbolic link in git, also one that leads nowhere yet", (context) => {
  const folder = mkdtempSync(join(tmpdir(), "links-"));
  context.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(join(folder, "src"));
  writeFileSync(join(folder, "src/a.ts"), "");
  symlinkSync("src/a.ts", join(folder, "file.ts"));
  symlinkSync("src", join(folder, "folder"));
  symlinkSync("dist/index.js", join(folder, "later.js"));
  execFileSync("git", ["-C", folder, "init", "--quiet"]);
  execFileSync("git", ["-C", folder, "add", "--all"]);
  assert.deepEqual(
    checkLinks(folder).problems.map((problem) => problem.split(": ")[0]),
    ["file.ts", "folder", "later.js"],
  );
});
