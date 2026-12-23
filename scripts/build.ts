// Compiles every package into its own dist/, from nothing, so that no old file stays behind.
import { spawnSync } from "node:child_process";
import { globSync, rmSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
for (const folder of globSync("packages/*/dist", { cwd: root })) {
  rmSync(join(root, folder), { recursive: true });
}
const { status, error } = spawnSync(join(root, "node_modules/.bin/tsc"), ["--build"], {
  cwd: join(root, "packages"),
  stdio: "inherit",
});
if (error !== undefined) {
  console.error(`Cannot start the compiler: ${error.message}. Run the install command from the README.`);
}
process.exitCode = status ?? 1;
