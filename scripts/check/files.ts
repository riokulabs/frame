import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Every file that is in git or could be added to it. */
export function repositoryFiles(folder: string): string[] {
  return execFileSync("git", ["-C", folder, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    stdio: "pipe",
  })
    .split("\0")
    .filter((file) => file !== "" && existsSync(join(folder, file)));
}
