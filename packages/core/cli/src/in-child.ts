// The process that a command starts to load an app. Here the code of the app and its plugins runs. It writes to the pipe
// with the number 3 with writes that wait, so that the last name is there even if the code that comes next never ends.
import { writeSync } from "node:fs";
import { type Prepared, type PreparedApp, type PrepareOptions, prepareApp } from "@unpublished/runtime";
import { asProblem, type CliAnswer } from "./answer.ts";
import type { Message } from "./child.ts";

function tell(message: Message): void {
  const bytes = Buffer.from(`${JSON.stringify(message)}\n`);
  for (let at = 0; at < bytes.length; ) {
    at += writeSync(3, bytes, at);
  }
}

const thrown = () => {
  tell({ thrown: true });
  process.exit(1);
};

/** Loads the app in the folder that the process was given. It reads nothing from outside the app. */
export async function answerWith(
  answerOf: (prepared: Prepared<PreparedApp>) => CliAnswer,
  options: Pick<PrepareOptions, "workedOut"> = {},
): Promise<void> {
  process.on("uncaughtException", thrown);
  const [, , folder = ""] = process.argv;
  try {
    const prepared = await prepareApp(
      folder,
      {},
      {
        ...options,
        outside: false,
        onLoad: (next) => tell({ loading: next }),
        onStep: (_, problems = []) => problems.length > 0 && tell({ problems: problems.map(asProblem) }),
      },
    );
    tell({ answer: answerOf(prepared) });
  } catch {
    thrown();
  }
}
