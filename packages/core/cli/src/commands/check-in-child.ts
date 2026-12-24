// The process that `check` starts. Here the code of the app and its plugins runs. It writes to the pipe with the number 3
// with writes that wait, so that the last name is there even if the code that comes next never ends.
import { writeSync } from "node:fs";
import { type Prepared, type PreparedApp, prepareApp } from "@unpublished/runtime";
import { asProblem, type CliAnswer } from "../answer.ts";
import type { Message } from "../child.ts";
import type { CheckResult } from "./check.ts";

function tell(message: Message): void {
  const bytes = Buffer.from(`${JSON.stringify(message)}\n`);
  for (let at = 0; at < bytes.length; ) {
    at += writeSync(3, bytes, at);
  }
}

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
      warnings: warnings.map(asProblem).map((warning) => ({ ...warning, where: [...warning.where] })),
    },
    problems: problems.map(asProblem),
  };
}

const thrown = () => {
  tell({ thrown: true });
  process.exit(1);
};
process.on("uncaughtException", thrown);

const [, , folder = ""] = process.argv;
try {
  const prepared = await prepareApp(
    folder,
    {},
    {
      outside: false,
      onLoad: (next) => tell({ loading: next }),
      onStep: (_, problems = []) => problems.length > 0 && tell({ problems: problems.map(asProblem) }),
    },
  );
  tell({ answer: answerOf(prepared) });
} catch {
  thrown();
}
