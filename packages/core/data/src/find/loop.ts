// The pages of a loop over all records of a list.
import { setTimeout as pause } from "node:timers/promises";
import { takesFewer } from "@unpublished/contracts";
import { isTooBusy } from "../error.ts";

/** The loop for whose next page a question is, or nothing. */
export function loopOf(question: object): object | undefined {
  const loop = (question as { readonly [takesFewer]?: unknown })[takesFewer];
  return typeof loop === "object" && loop !== null ? loop : undefined;
}

const pauseMs = 1000;
const mostTries = 10;

/**
 * Half of the work of a loop is done when the texts of others fill the memory, so its question waits for room and is asked again.
 * Only for a question with a connection of its own: one in an action would hold that of the action meanwhile.
 */
export async function askedAgain<T>(question: object, ask: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    try {
      return await ask();
    } catch (error) {
      if (loopOf(question) === undefined || tries === mostTries || !isTooBusy(error)) {
        throw error;
      }
      await pause(pauseMs);
    }
  }
}
