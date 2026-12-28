import { type ActionFailure, DataError, type DataErrorCode, madeByFramework } from "@unpublished/contracts";

export { DataError };

/** An error for whoever asked. `message` and `fields` hold nothing that they may not know. */
export class RaisedDataError extends DataError {
  constructor(
    code: DataErrorCode,
    message: string,
    fields: readonly string[] = [],
    current?: ActionFailure["current"],
  ) {
    super(madeByFramework, code, message, fields, current);
  }
}

/**
 * The database refused the record itself: a value is taken, or what it points to is gone. Often this comes out only when the action has
 * ended, so its kind says that it is about what the caller sent.
 */
export class RefusedWriteError extends RaisedDataError {}

/**
 * Whether the question or the value itself is wrong. Where code asked it, that is a mistake in the code: whoever called it has
 * not sent the question, and cannot correct it.
 */
export const isWrongQuestion = (error: unknown): error is DataError =>
  error instanceof DataError && ["input.invalid", "data.query_too_large"].includes(error.code);

/** The code of `data`, as it stands in a stack. */
const ownFolder = import.meta.url.slice(0, import.meta.url.lastIndexOf("/") + 1);
/** Such as `undefined` in a condition. Those that code of the app throws have their own place. */
const isRefusedHere = (error: unknown): error is TypeError =>
  error instanceof TypeError &&
  String(error.stack)
    .split("\n")
    .find((line) => line.startsWith("    at "))
    ?.includes(ownFolder) === true;

/**
 * Call it when code asks. What it gives puts that place into the stack of a wrong question. The error is made deep in the
 * framework, later, where no line of the app stands in the stack any more.
 */
export function noteCall(): (error: unknown) => unknown {
  const call = { stack: "" };
  Error.captureStackTrace(call, noteCall);
  return (error) => {
    if (isWrongQuestion(error) || isRefusedHere(error)) {
      const frames = call.stack.split("\n").filter((line) => line.startsWith("    at "));
      error.stack = [`Error: ${error.message}`, ...frames].join("\n");
    }
    return error;
  };
}

/** The same for a hidden record, a deleted one, and an ID that nobody has. `fields` are the relations that point to it. */
export const notFound = (fields?: readonly string[]) =>
  new RaisedDataError("data.not_found", "There is no such record, or you may not see it.", fields);

/** Leaving something out without a word would do something else than was asked. */
export function notYet(what: string): never {
  throw new Error(`The framework cannot do this yet: ${what}.`);
}

/** The long texts of others fill the memory. Waiting for room would hold a connection. */
export const tooBusy = () => new RaisedDataError("system.busy", "Too much is going on at once. Try again.");
export const isTooBusy = (error: unknown): boolean => error instanceof DataError && error.code === "system.busy";
