// Refuses installed packages that are not the ones in the lock file. The other checks read only the lock file, so after
// it was put back without a new install, a package that it does not allow would still run.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Result } from "./result.ts";

/** Only for a lock file that `checkPackageAge` has accepted. It does not see a file that was changed by hand later. */
export function checkInstalledVersions(folder: string): Result {
  const installed = join(folder, "node_modules");
  if (!existsSync(installed)) {
    return { problems: [], note: "nothing installed" }; // Loading the next checks says what to do.
  }
  const record = join(installed, ".pnpm/lock.yaml");
  if (!existsSync(record)) {
    const problem =
      "node_modules: pnpm did not install this, so nobody knows what it is. Delete the folder and run the install " +
      "command from the README.";
    return { problems: [problem], note: "" };
  }
  // pnpm keeps a copy of what it installed: the last document of the lock file. The one before it names only pnpm.
  const locked = readFileSync(join(folder, "pnpm-lock.yaml"), "utf8").split("\n---\n").at(-1);
  const same = readFileSync(record, "utf8") === locked;
  const problem =
    "node_modules: what is installed is not what pnpm-lock.yaml says. Run the install command from the README.";
  return { problems: same ? [] : [problem], note: "" };
}
