// What a pull request changed, so that CI runs only the tests that can notice it.
import { spawnSync } from "node:child_process";

/** The files that differ since `base`, or nothing if git cannot say it. */
export function changedSince(root: string, base: string): readonly string[] | undefined {
  if (base === "") {
    return undefined; // For git, that would be the commit itself.
  }
  const { status, stdout } = spawnSync("git", ["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`], {
    cwd: root,
    encoding: "utf8",
  });
  return status === 0 ? stdout.split("\0").filter(Boolean) : undefined;
}

/**
 * Nothing but this can never make a test on a database, in a container or inside another server fail. The guides are left
 * out: tests follow them and run their code. So are the pages beside the packages and examples, which are copied and packed.
 */
const isText = (file: string): boolean =>
  (file.startsWith("docs/") && !file.startsWith("docs/guides/")) || /^(?:\.github\/)?[^/]+\.md$/u.test(file);

/** Whether only text differs since `base`. No, if nobody knows what changed, and without `base`, as on your own computer. */
export function isOnlyText(root: string, base = process.env["COMPARED_WITH"]): boolean {
  const changed = base === undefined ? undefined : changedSince(root, base);
  return changed !== undefined && changed.length > 0 && changed.every(isText);
}
