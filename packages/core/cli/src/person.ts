// Asks for what is missing, but only if a person is there (RFC 26 rules 11 to 13).
import { createInterface } from "node:readline/promises";
import type { CliProblem } from "./answer.ts";

const isThere = (asksJson: boolean): boolean => !asksJson && process.stdin.isTTY && process.stderr.isTTY;

const missing = (option: string, message: string): { ok: false; problem: CliProblem } => ({
  ok: false,
  problem: { code: "cli.missing_value", where: ["command line"], message, fix: `write "--${option}=" and the value.` },
});

/** The value for `option`. The question goes to standard error, so standard output holds the answer alone. */
export async function askFor(
  option: string,
  question: string,
  asksJson: boolean,
): Promise<{ ok: true; value: string } | { ok: false; problem: CliProblem }> {
  if (!isThere(asksJson)) {
    return missing(option, `"--${option}" is missing, and nobody is there who could be asked.`);
  }
  const lines = createInterface({ input: process.stdin, output: process.stderr });
  const gone = new Promise<string>((resolve) => lines.once("close", () => resolve("")));
  try {
    // Ctrl+C rejects, and Ctrl+D only closes.
    const value = await Promise.race([lines.question(`${question}: `).catch(() => ""), gone]);
    return value === "" ? missing(option, `Nothing was given for "--${option}".`) : { ok: true, value };
  } finally {
    lines.close();
  }
}
