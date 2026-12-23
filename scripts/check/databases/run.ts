// The command test:db. Its arguments are the patterns of the test files.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import { repositoryFiles } from "../files.ts";
import { testOnDatabases } from "./databases.ts";
import { brokenServers, realCases } from "./real-cases.ts";

const patterns = process.argv.slice(2);
if (patterns.length === 0) {
  throw new Error('The patterns of the test files are missing. Look at "test:db" in package.json.');
}
const root = join(import.meta.dirname, "../../..");
const folder = mkdtempSync(join(tmpdir(), "database-tests-"));
try {
  const passed = await testOnDatabases({
    root,
    files: repositoryFiles(root).filter((file) => patterns.some((pattern) => matchesGlob(file, pattern))),
    program: "podman",
    seconds: 60,
    secondsToStart: 60,
    cases: realCases(folder),
    broken: brokenServers,
    report: (line) => console.log(line),
  });
  process.exitCode = passed ? 0 : 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
