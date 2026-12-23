import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "./result.ts";

function listFiles(folder: string, ...options: string[]): string[] {
  return execFileSync("git", ["-C", folder, "ls-files", "-z", ...options], {
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    stdio: "pipe",
  })
    .split("\0")
    .filter((file) => file !== "" && existsSync(join(folder, file)));
}

/** Every file that is in git or could be added to it. */
export function repositoryFiles(folder: string): string[] {
  return listFiles(folder, "--cached", "--others", "--exclude-standard");
}

/** The text of each file under its path. */
export function readFiles(folder: string, files: string[]): Record<string, string> {
  return Object.fromEntries(files.map((file) => [file, readFileSync(join(folder, file), "utf8")]));
}

/** Lint and the search for copies pass over what .gitignore names, so such a file may not be in git. */
export function checkIgnoredFiles(folder: string): Result {
  // Only the .gitignore files of the repository count, not the settings of one computer.
  const problems = listFiles(folder, "--cached", "--ignored", "--exclude-per-directory=.gitignore").map(
    (file) =>
      `${file}: this file is in git, but .gitignore names it, so not every check reads it. ` +
      `Change .gitignore, or take the file out of git: git rm --cached ${file}`,
  );
  return { problems, note: "" };
}
