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
export const isText = (file: string): boolean =>
  /^docs\/(?!guides\/).*\.(?:md|svg|png)$/u.test(file) || /^(?:\.github\/)?[^/]+\.md$/u.test(file);
