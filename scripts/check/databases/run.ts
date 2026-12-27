// The command test:db. Its arguments are the patterns of the test files. With DATABASE_PART it runs a part of them.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import { isOnlyText } from "../changed.ts";
import { repositoryFiles } from "../files.ts";
import { testOnDatabases } from "./databases.ts";
import { filesOf } from "./parts.ts";
import { brokenServers, realCases } from "./real-cases.ts";

const patterns = process.argv.slice(2);
if (patterns.length === 0) {
  throw new Error('The patterns of the test files are missing. Look at "test:db" in package.json.');
}
/** There, such a line also stands on the page of the run. Nobody opens the log of a job that passed. */
const isOnGitHub = process.env["GITHUB_ACTIONS"] === "true";
const root = join(import.meta.dirname, "../../..");
if (isOnlyText(root)) {
  console.log("Only text changed, so no test on a database runs.");
  process.exit();
}
const all = repositoryFiles(root).filter((file) => patterns.some((pattern) => matchesGlob(file, pattern)));
const files = filesOf(all, process.env["DATABASE_PART"]);
if (files.length < all.length) {
  console.log(`Part ${process.env["DATABASE_PART"]}: ${files.length} of ${all.length} files`);
}
const folder = mkdtempSync(join(tmpdir(), "database-tests-"));
try {
  const passed = await testOnDatabases({
    root,
    files,
    program: "podman",
    seconds: 60,
    secondsToWarn: 40,
    secondsToStart: 60,
    cases: realCases(folder),
    broken: brokenServers,
    report: (line) =>
      console.log(isOnGitHub && line.startsWith("SLOW") ? `::warning title=Slow test file::${line}` : line),
  });
  process.exitCode = passed ? 0 : 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
