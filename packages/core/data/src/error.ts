import type { ActionFailure } from "@unpublished/contracts";

/** An error for whoever asked. `message` and `fields` hold nothing that they may not know. */
export class DataError extends Error {
  readonly code: string;
  readonly fields: readonly string[];
  /** With `data.version_conflict` (rule 13). */
  readonly current: ActionFailure["current"];

  constructor(code: string, message: string, fields: readonly string[] = [], current?: ActionFailure["current"]) {
    super(message);
    this.code = code;
    this.fields = fields;
    this.current = current;
  }
}

/**
 * Whether the question or the value itself is wrong. Where code asked it, that is a mistake in the code: whoever called it has
 * not sent the question, and cannot correct it.
 */
export const isWrongQuestion = (error: unknown): error is DataError =>
  error instanceof DataError && ["input.invalid", "data.query_too_large"].includes(error.code);

/**
 * Call it when code asks. What it gives puts that place into the stack of a wrong question. The error is made deep in the
 * framework, later, where no line of the app stands in the stack any more.
 */
export function noteCall(): (error: unknown) => unknown {
  const call = { stack: "" };
  Error.captureStackTrace(call, noteCall);
  return (error) => {
    if (isWrongQuestion(error)) {
      const frames = call.stack.split("\n").filter((line) => line.startsWith("    at "));
      error.stack = [`Error: ${error.message}`, ...frames].join("\n");
    }
    return error;
  };
}

/** The same for a hidden record, a deleted one, and an ID that nobody has. `fields` are the relations that point to it. */
export const notFound = (fields?: readonly string[]) =>
  new DataError("data.not_found", "There is no such record, or you may not see it.", fields);

/** Leaving something out without a word would do something else than was asked. */
export function notYet(what: string): never {
  throw new Error(`The framework cannot do this yet: ${what}.`);
}

/** The long texts of others fill the memory. Waiting for room would hold a connection. */
export const tooBusy = () => new DataError("system.busy", "Too much is going on at once. Try again.");
export const isTooBusy = (error: unknown): boolean => error instanceof DataError && error.code === "system.busy";
