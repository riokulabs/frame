// The command test:db. Its arguments are the patterns of the test files. With DATABASE_PART it runs a part of them.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import { testsToRun } from "../affected.ts";
import { repositoryFiles } from "../files.ts";
import { runsAlone } from "./alone.ts";
import { testOnDatabases } from "./databases.ts";
import { filesOf } from "./parts.ts";
import { brokenServers, realCases } from "./real-cases.ts";
import { secondsOf, secondsOfCases, usualSeconds } from "./seconds.ts";

const patterns = process.argv.slice(2);
if (patterns.length === 0) {
  throw new Error('The patterns of the test files are missing. Look at "test:db" in package.json.');
}
/** There, such a line also stands on the page of the run. Nobody opens the log of a job that passed. */
const isOnGitHub = process.env["GITHUB_ACTIONS"] === "true";
const root = join(import.meta.dirname, "../../..");
const all = repositoryFiles(root).filter((file) => patterns.some((pattern) => matchesGlob(file, pattern)));
const needed = testsToRun(root, all);
if (needed.length > 0 && needed.length < all.length) {
  console.log(`This change can break ${needed.length} of ${all.length} files. The merge queue runs all of them.`);
}
const part = process.env["DATABASE_PART"];
const isAlone = (file: string) => runsAlone(root, file);
const listed = (file: string) => secondsOf[file] ?? usualSeconds;
/** Beside another one, a file takes a little longer: two at once took 0.57 of the time of one after the other. */
const lengths = Object.fromEntries(needed.map((file) => [file, isAlone(file) ? listed(file) : listed(file) * 0.6]));
// The longest first, so that none is left over at the end while nothing runs beside it.
const files = filesOf(needed, part, lengths, secondsOfCases).sort((one, other) => listed(other) - listed(one));
/** They show that a failure is noticed. Once in a whole run is enough. */
const hasCases = part === undefined || part.startsWith("1/");
if (files.length < needed.length) {
  console.log(`Part ${part}: ${files.length} of ${needed.length} files`);
}
if (files.length === 0 && all.length > 0) {
  console.log("No test on a database can notice this change here.");
  process.exit();
}
const folder = mkdtempSync(join(tmpdir(), "database-tests-"));
try {
  const passed = await testOnDatabases({
    root,
    files,
    program: "podman",
    seconds: 60,
    secondsToWarn: 40,
    secondsListed: listed,
    runsAlone: isAlone,
    secondsToStart: 60,
    cases: hasCases ? realCases(folder) : [],
    broken: hasCases ? brokenServers : [],
    report: (line) =>
      console.log(isOnGitHub && /^(?:SLOW|OLD) /u.test(line) ? `::warning title=Slow test file::${line}` : line),
  });
  process.exitCode = passed ? 0 : 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
