// The process that `check` starts.
import { nextRuns, type Prepared, type PreparedApp } from "@unpublished/runtime";
import { asProblem, type CliAnswer } from "../answer.ts";
import { answerWith } from "../in-child.ts";
import type { CheckResult } from "./check.ts";

const schedulesOf = (app: PreparedApp) => nextRuns(app, Date.now(), 3);

function answerOf(prepared: Prepared<PreparedApp>): CliAnswer<CheckResult> {
  const { notRun, problems } = prepared.ok ? { notRun: [], problems: [] } : prepared;
  const {
    notChecked,
    notFollowed,
    warnings = [],
  } = prepared.ok ? prepared.value : { ...prepared, notChecked: [], notFollowed: [] };
  return {
    ok: prepared.ok,
    result: {
      notRun: [...notRun],
      notChecked: ["outside", "database", ...notChecked],
      notFollowed: [...notFollowed],
      schedules: prepared.ok ? schedulesOf(prepared.value) : [],
      warnings: warnings.map(asProblem).map((warning) => ({ ...warning, where: [...warning.where] })),
    },
    problems: problems.map(asProblem),
  };
}

await answerWith(answerOf);
