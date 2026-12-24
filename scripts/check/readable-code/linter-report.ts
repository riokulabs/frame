// Reads what the linter says about long files, long functions and complicated functions.
import { relative } from "node:path";

const tooComplicated = "lint/complexity/noExcessiveCognitiveComplexity";

/** The three rules have the level "info" in biome.json, so the linter alone never fails because of them. */
export const linterArguments = [
  "lint",
  "--reporter=github",
  "--max-diagnostics=none",
  "--colors=off",
  "--only=complexity/noExcessiveCognitiveComplexity",
  "--only=complexity/noExcessiveLinesPerFunction",
  "--only=style/noExcessiveLinesPerFile",
];

export interface LinterFinding {
  file: string;
  line: number;
  message: string;
  /** Otherwise the file or the function is only long. */
  isTooComplicated: boolean;
}

/** `output` has one line for each finding, in the form that GitHub reads. */
export const readLinterReport = (output: string, root: string): LinterFinding[] =>
  [...output.matchAll(/^::\w+ title=([^,]+),file=([^,]+),line=(\d+),[^:]*::(.*)$/gmu)].map(
    ([, rule = "", file = "", line = "", message = ""]) => ({
      file: file.startsWith("/") ? relative(root, file) : file,
      line: Number(line),
      message,
      isTooComplicated: rule === tooComplicated,
    }),
  );
