// Asks for what is missing, but only if a person is there (RFC 26 rules 11 to 13).
import { createInterface } from "node:readline/promises";
import type { CliProblem } from "./answer.ts";

/** Whether somebody can be asked. It is known before the app is read or the database is asked. */
export const isThere = (asksJson: boolean): boolean => !asksJson && process.stdin.isTTY && process.stderr.isTTY;

const missing = (message: string, fix: string): { ok: false; problem: CliProblem } => ({
  ok: false,
  problem: { code: "cli.missing_value", where: ["command line"], message, fix },
});

/** The value for `option`, which is typed as `written`. The question goes to standard error, so standard output holds the answer alone. */
export async function askFor(
  option: string,
  question: string,
  asksJson: boolean,
  { written, fix } = { written: `--${option}`, fix: `write "--${option}=" and the value.` },
): Promise<{ ok: true; value: string } | { ok: false; problem: CliProblem }> {
  if (!isThere(asksJson)) {
    return missing(`"${written}" is missing, and nobody is there who could be asked.`, fix);
  }
  const value = await ask(`${question}: `);
  return value === "" ? missing(`Nothing was given for "${written}".`, fix) : { ok: true, value };
}

/** Only the whole word counts, so that no key pressed by chance is a yes. */
export const agrees = async (question: string, asksJson: boolean): Promise<boolean> =>
  isThere(asksJson) && (await ask(`${question}\nWrite "yes" to agree: `)) === "yes";

/** For what somebody has to write themselves, such as the name of a database. What comes through a pipe is nobody's answer. */
export const typed = async (question: string, asksJson: boolean): Promise<string> =>
  isThere(asksJson) ? ask(question) : "";

/** Empty if the person went away: Ctrl+C rejects, and Ctrl+D only closes. */
async function ask(question: string): Promise<string> {
  const lines = createInterface({ input: process.stdin, output: process.stderr });
  const gone = new Promise<string>((resolve) => lines.once("close", () => resolve("")));
  try {
    return await Promise.race([lines.question(question).catch(() => ""), gone]);
  } finally {
    lines.close();
  }
}
