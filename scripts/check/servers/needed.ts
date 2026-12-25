// Whether a pull request changed something that the tests inside other servers look at.
import { spawnSync } from "node:child_process";

const watched = [
  ...["packages/core/http/", "packages/core/runtime/", "packages/public/app/", "tests/servers/"],
  ...["scripts/check/servers/", ".github/workflows/ci.yml"],
];

/** The files that differ since `base`, or nothing if git cannot say it. */
export function changedSince(root: string, base: string): readonly string[] | undefined {
  const { status, stdout } = spawnSync("git", ["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`], {
    cwd: root,
    encoding: "utf8",
  });
  return status === 0 ? stdout.split("\0").filter(Boolean) : undefined;
}

/** What nobody knows counts as changed. */
export const isNeeded = (changed: readonly string[] | undefined): boolean =>
  changed === undefined || changed.some((file) => watched.some((place) => file.startsWith(place)));
