// The command test:servers: an app inside Hono, Express and Next.js. Its arguments are the patterns of the test files. These
// packages stand in tests/servers/ with a lock file of their own, and only this command installs them.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { testsToRun } from "../affected.ts";
import { changedSince } from "../changed.ts";
import { repositoryFiles } from "../files.ts";
import { isNeeded } from "./needed.ts";
import { env, runFile } from "./run-file.ts";

const root = join(import.meta.dirname, "../../..");
const folder = join(root, "tests/servers");

function runs(name: string, program: string, args: readonly string[], cwd = root): boolean {
  const { status } = spawnSync(program, args, { cwd, env, stdio: "inherit" });
  console.log(`${status === 0 ? "ok    " : "FAILED"} ${name}`);
  return status === 0;
}

const patterns = process.argv.slice(2);
const files = repositoryFiles(root).filter((file) => patterns.some((pattern) => matchesGlob(file, pattern)));
const base = process.env["COMPARED_WITH"];
if (!existsSync(join(folder, "package.json"))) {
  if (files.length > 0) {
    throw new Error(`tests/servers/package.json is missing, so nothing runs ${files.join(", ")}. Add it.`);
  }
  console.log("There is no tests/servers/package.json, so there is nothing to run.");
} else if (
  testsToRun(root, files).length === 0 ||
  (process.env["ONLY_AFFECTED"] === "true" && !isNeeded(changedSince(root, base ?? "")))
) {
  console.log("Nothing changed that these tests look at.");
} else if (files.length === 0) {
  throw new Error('No test file fits the patterns. Look at "test:servers" in package.json.');
} else {
  const isReady =
    runs("install", "npm", ["ci"], folder) &&
    runs("types", process.execPath, ["node_modules/typescript/lib/tsc.js", "--project", folder]);
  const results = isReady ? files.map((file) => runFile(root, file)) : [];
  for (const { report } of results) {
    console.log(report);
  }
  process.exitCode = isReady && results.every(({ passed }) => passed) ? 0 : 1;
}
