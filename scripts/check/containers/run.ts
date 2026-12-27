// The command test:container. Its argument is the pattern of the test files.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import { isOnlyText } from "../changed.ts";
import { repositoryFiles } from "../files.ts";
import { testInContainers } from "./containers.ts";
import { realCases } from "./real-cases.ts";

const [, , pattern] = process.argv;
if (pattern === undefined) {
  throw new Error('The pattern of the test files is missing. Look at "test:container" in package.json.');
}
const root = join(import.meta.dirname, "../../..");
if (isOnlyText(root)) {
  console.log("Only text changed, so no test in a container runs.");
  process.exit();
}
const folder = mkdtempSync(join(tmpdir(), "container-tests-"));
try {
  const passed = await testInContainers({
    root,
    files: repositoryFiles(root).filter((file) => matchesGlob(file, pattern)),
    program: "podman",
    seconds: 60,
    cases: realCases(root, folder),
    report: (line) => console.log(line),
  });
  process.exitCode = passed ? 0 : 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
