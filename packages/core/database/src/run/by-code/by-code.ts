// The code of a migration, for the rest of this package.
import type { DescribeCode } from "../../plan/plan.ts";
import { openCode } from "./closed-process.ts";

export { type CodeChange, type MigrationFile, openCode, type WorkedOut } from "./closed-process.ts";
export { type CodeCount, type LeftRecords, leftProblem, workOutRecords } from "./work-out.ts";

/** Loads the code of a migration once, in its own process, and gives what it names. */
export const describeCode: DescribeCode = async (given) => {
  const opened = await openCode(given);
  if (!opened.ok) {
    return opened;
  }
  const { changes } = opened.code;
  opened.code.close();
  return { ok: true, changes };
};
