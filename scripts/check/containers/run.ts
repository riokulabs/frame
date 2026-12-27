// The command test:container. Its argument is the pattern of the test files.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import { testsToRun } from "../affected.ts";
import { repositoryFiles } from "../files.ts";
import { testInContainers } from "./containers.ts";
import { realCases } from "./real-cases.ts";

const [, , pattern] = process.argv;
if (pattern === undefined) {
  throw new Error('The pattern of the test files is missing. Look at "test:container" in package.json.');
}
const root = join(import.meta.dirname, "../../..");
const all = repositoryFiles(root).filter((file) => matchesGlob(file, pattern));
const files = testsToRun(root, all);
if (files.length === 0 && all.length > 0) {
  console.log("Nothing changed that a test in a container can notice.");
  process.exit();
}
if (files.length < all.length) {
  console.log(`This change can break ${files.length} of ${all.length} files. The merge queue runs all of them.`);
}
const folder = mkdtempSync(join(tmpdir(), "container-tests-"));
try {
  const passed = await testInContainers({
    root,
    files: [...files],
    program: "podman",
    seconds: 60,
    atOnce: 3, // Each has one processor. A machine of GitHub has four, and podman needs some of it too.
    cases: realCases(root, folder),
    report: (line) => console.log(line),
  });
  process.exitCode = passed ? 0 : 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
