import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function gitFiles(folder: string, ...options: string[]): string[] {
  return execFileSync("git", ["-C", folder, "ls-files", "-z", ...options], {
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    stdio: "pipe",
  })
    .split("\0")
    .filter((entry) => entry !== "");
}

export const listFiles = (folder: string, ...options: string[]) =>
  gitFiles(folder, ...options).filter((file) => existsSync(join(folder, file)));

/** Every file that is in git or could be added to it. */
export function repositoryFiles(folder: string): string[] {
  return listFiles(folder, "--cached", "--others", "--exclude-standard");
}

/** The text of each file under its path. */
export function readFiles(folder: string, files: string[]): Record<string, string> {
  return Object.fromEntries(files.map((file) => [file, readFileSync(join(folder, file), "utf8")]));
}
