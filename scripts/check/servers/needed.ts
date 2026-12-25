// Whether a pull request changed something that the tests inside other servers look at.
import { spawnSync } from "node:child_process";

/**
 * What takes a request or makes its answer, and what the tests are made of. The packages further down, such as `data` and
 * `kernel`, are left out on purpose: they know no server, and nearly every pull request would install all of this. The price
 * is that a fault from there shows only in the next pull request that changes one of these.
 */
const watched = [
  ...["packages/core/http/", "packages/core/routes/", "packages/core/runtime/", "packages/public/app/"],
  ...["tests/servers/", "tests/support/"],
  ...["scripts/check/servers/", ".github/workflows/ci.yml"],
];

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

/** What nobody knows counts as changed. */
export const isNeeded = (changed: readonly string[] | undefined): boolean =>
  changed === undefined || changed.some((file) => watched.some((place) => file.startsWith(place)));
