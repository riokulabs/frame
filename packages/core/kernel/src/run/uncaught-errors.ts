// Errors that nobody caught: the first is reported, and the others are counted (RFC 11 rule 25).
import type { RunProblem } from "@unpublished/contracts";
import { holdsKnownSecret } from "../load/load.ts";
import { type ShownError, showError } from "../show-error.ts";
import type { Show } from "./plugin-steps.ts";

/** For an error that comes before the app is started. */
export const uncaughtError = (error: unknown): RunProblem => problemOf(showError(undefined, error, holdsKnownSecret));

function problemOf({ text, places, fix = "handle this error where it happens." }: ShownError): RunProblem {
  return {
    code: "app.uncaught_error",
    message: `Nobody caught an error.\n${text}`,
    where: places,
    fix,
  };
}

export class UncaughtErrors {
  #first: RunProblem | undefined;
  #more = 0;

  /** Gives a problem for the first one only. */
  add(error: unknown, show: Show): RunProblem[] {
    if (this.#first !== undefined) {
      this.#more += 1;
      return [];
    }
    this.#first = problemOf(show(undefined, error));
    return [this.#first];
  }

  /** Writes the number of the others into the problem of the first. */
  finish(): void {
    if (this.#first !== undefined && this.#more > 0) {
      this.#first.message += `\nWhile the app stopped, nobody caught ${this.#more} more.`;
    }
  }
}
