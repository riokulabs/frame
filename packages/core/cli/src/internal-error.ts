// What is said when something throws that should not (RFC 26 rule 15).
import type { CliProblem } from "./answer.ts";

const kinds = ["TypeError", "RangeError", "SyntaxError", "ReferenceError", "URIError", "EvalError", "AggregateError"];
const mostPlaces = 5;

/**
 * The kind of the error and the places in the code, and never its text: a driver may put a password there. Only for an
 * error of our own code. What code of an app throws can hold a secret in every part, so of that nothing is shown.
 */
export function internalError(error: unknown): CliProblem {
  const { name, message, stack } = error instanceof Error ? error : { name: "", message: "", stack: "" };
  // The text stands in front of the places, and could look like one.
  const afterText = String(stack).split(String(message)).at(-1) ?? "";
  const places = [...afterText.matchAll(/^ +at .*?((?:file:\/\/|node:)[^\s()]+:\d+:\d+)\)?$/gmu)].map(
    ([, at = ""]) => at,
  );
  return {
    code: "cli.internal_error",
    where: places.slice(0, mostPlaces),
    message: `Something went wrong in the program itself: ${kinds.includes(name) ? name : "Error"}. The text of the error is left out, because it could hold a password.`,
    fix: "report it, with these places.",
  };
}
