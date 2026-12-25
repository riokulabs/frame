// In which queue for the database a request waits, from its first look at the sign-in to its end (RFC 64).
import type { Caller, Heard, KnownCallers } from "@unpublished/control-plane";
import { standIn, strangers, withPlace } from "@unpublished/database";
import { isInRequest, perRequest } from "./request-context.ts";

/** Until more is known, whoever asks is a stranger. */
export const asStranger = <T>(run: () => T): T =>
  withPlace(() => {
    standIn(strangers);
    return run();
  });

const turnOfRequest = perRequest((signal) => {
  let entered: { readonly workspaceId: string; readonly done: (heard: Heard | undefined) => void } | undefined;
  let isOver = false;
  const heard = (answer: Heard | undefined): void => {
    if (entered === undefined) {
      return; // It has no sign-in, or the answer was there already.
    }
    const { workspaceId, done } = entered;
    entered = undefined;
    done(answer);
    if (answer !== undefined) {
      standIn(answer === "counts" ? workspaceId : strangers);
    }
  };
  return {
    async enter(known: KnownCallers, caller: Caller) {
      if (entered !== undefined) {
        return; // Its checks can ask twice who is there. It would wait for itself.
      }
      const { queue, done } = await known.enter(caller, signal);
      if (isOver) {
        done(undefined); // It ended while it waited, and nobody else would give its turn back.
        signal.throwIfAborted();
        return;
      }
      entered = { workspaceId: caller.workspaceId, done };
      standIn(queue);
    },
    heard,
    // Its caller left, or it needed no workspace: the next one with this secret asks.
    end: async () => {
      isOver = true;
      heard(undefined);
    },
  };
});

/**
 * Before the database is asked who this is. It can wait for another request with the same secret. `known` is what this
 * server remembers.
 */
export const enterQueue = (known: KnownCallers, caller: Caller): Promise<void> => turnOfRequest().enter(known, caller);

/** What the database said of whoever asks. Nothing: it gave no answer. Outside of a request nobody waits for it. */
export function heardOfCaller(heard: Heard | undefined): void {
  if (isInRequest()) {
    turnOfRequest().heard(heard);
  }
}
