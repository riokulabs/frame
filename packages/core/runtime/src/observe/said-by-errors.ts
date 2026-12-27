// What an error says, for the developer in front of the screen. It can hold what a customer typed, so it never gets into a
// log: it is no part of the error as it is shown, and stands beside it here.
import type { ShownError } from "@unpublished/contracts";

const said = new WeakMap<ShownError, readonly string[]>();

export function noteSaid(shown: ShownError, texts: readonly string[]): void {
  said.set(shown, texts);
}

/** The lines behind a report. Nothing in production, because nobody has noted anything there. */
export function saidInWords(shown: ShownError | undefined): string {
  const [first, ...causes] = (shown && said.get(shown)) ?? [];
  return first === undefined
    ? ""
    : [`  The error says: ${first}\n`, ...causes.map((cause) => `  Its cause says: ${cause}\n`)].join("");
}
