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

/** The same for a hidden record, a deleted one, and an ID that nobody has. `fields` are the relations that point to it. */
export const notFound = (fields?: readonly string[]) =>
  new DataError("data.not_found", "There is no such record.", fields);

/** Leaving something out without a word would do something else than was asked. */
export function notYet(what: string): never {
  throw new Error(`The framework cannot do this yet: ${what}.`);
}
