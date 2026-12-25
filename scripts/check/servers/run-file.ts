import { spawnSync } from "node:child_process";
import { checkTestRun } from "../test-files/test-files.ts";

/** Next.js would send its maker how it is used. The other variable would tell a file that a test runner reads its report. */
export const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NODE_TEST_CONTEXT: undefined };

/** Runs one test file by itself. Without a test that passed, it counts as failed, also if nothing in it failed. */
export function runFile(root: string, file: string): { readonly passed: boolean; readonly report: string } {
  const run = spawnSync(process.execPath, ["--test-reporter=spec", file], { cwd: root, env, encoding: "utf8" });
  const { problems, note } = checkTestRun(run.stdout);
  if (run.status === 0 && problems.length === 0) {
    return { passed: true, report: `ok     ${file} (${note})` };
  }
  const problem = run.status === 0 ? "no test ran in it" : `exit code ${run.status}`;
  return { passed: false, report: `FAILED ${file}: ${problem}\n${run.stdout}${run.stderr}` };
}
