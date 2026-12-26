// A copy of the framework in which a test breaks something.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { TestReport } from "@unpublished/testing";
import { packages, temporary } from "./folder.ts";

const run = promisify(execFile);

/** The built packages, with their links among each other. */
function copied(): string {
  const root = mkdtempSync(join(temporary, "copy-"));
  const isNeeded = (path: string) =>
    !["src", "test", "README.md"].includes(basename(path)) || !path.includes("packages/");
  for (const kind of ["core", "public"]) {
    cpSync(join(packages, kind), join(root, "packages", kind), {
      ...{ recursive: true, verbatimSymlinks: true, filter: isNeeded },
    });
  }
  symlinkSync(join(packages, "../node_modules"), join(root, "node_modules"));
  return root;
}

export function replace(file: string, from: string, to: string): void {
  const text = readFileSync(file, "utf8");
  assert.equal(text.split(from).length, 2, `${file} has to have it once: ${from}`);
  writeFileSync(
    file,
    text.replace(from, () => to),
  );
}

/** What one of the tests says of this app with the copy. `breakIt` gets the folder of the built `database`. */
export async function reportOfCopy(
  test: "checkLeaks" | "checkConformance",
  app: string,
  breakIt: (database: string) => void,
): Promise<TestReport> {
  const copy = copied();
  breakIt(join(copy, "packages/core/database/dist"));
  // A file of the copy, so that it loads the packages of the copy.
  const file = join(copy, "packages/public/testing/check.js");
  writeFileSync(
    file,
    `import { ${test} } from "./dist/index.js";
     process.stdout.write(JSON.stringify(await ${test}(process.argv[2])));`,
  );
  const { stdout } = await run(process.execPath, [file, app]);
  return JSON.parse(stdout);
}
