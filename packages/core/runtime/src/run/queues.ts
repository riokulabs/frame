// In which queue for the database a request waits, from its first look at the sign-in to its end (RFC 64).
import { type Caller, type Heard, type KnownCallers, type Turn, WaitedTooLong } from "@unpublished/control-plane";
import { newSignIns, refuseNow, standIn, strangers, withPlace } from "@unpublished/database";
import type { Counts } from "./in-progress.ts";
import { isInRequest, perRequest } from "./request-context.ts";
import { beginInLine, movePlaceTo } from "./request-place.ts";

/** Until more is known, whoever asks is a stranger. */
export const asStranger = <T>(run: () => T): T =>
  withPlace(() => {
    standIn(strangers);
    return run();
  });

/** For the database, and with its place in the server. */
function waitIn(line: string, waitedMs = 0): void {
  standIn(line, waitedMs);
  movePlaceTo(line);
}

/**
 * For a message with a right signature. While its company is looked for, it waits like a sign-in that is new here, and never
 * with the strangers: they can be so many that a payment would get no connection.
 */
export async function asCompany(find: () => Promise<string>): Promise<string> {
  waitIn(newSignIns);
  const workspaceId = await find();
  waitIn(workspaceId);
  return workspaceId;
}

const turnOfRequest = perRequest((signal) => {
  let entered: { readonly workspaceId: string; readonly done: Turn["done"] } | undefined;
  let isOver = false;
  const heard = (answer: Heard | undefined, company?: string): void => {
    if (entered === undefined) {
      return; // It has no sign-in, or the answer was there already.
    }
    const { workspaceId, done } = entered;
    entered = undefined;
    const queue = company ?? workspaceId;
    done(answer, queue);
    if (answer !== undefined) {
      waitIn(answer === "counts" ? queue : strangers);
    }
  };
  return {
    async enter(known: KnownCallers, caller: Caller) {
      if (entered !== undefined) {
        return true; // Its checks can ask twice who is there. It would wait for itself.
      }
      const began = performance.now();
      const turn = await known.enter(caller, signal).catch((error: unknown) => {
        if (error instanceof WaitedTooLong) {
          return undefined;
        }
        throw error;
      });
      if (turn === undefined) {
        refuseNow({ isShort: false, takesTooMuch: false });
        return false;
      }
      const { queue, done } = turn;
      if (isOver) {
        done(undefined); // It ended while it waited, and nobody else would give its turn back.
        signal.throwIfAborted();
        return false;
      }
      entered = { workspaceId: caller.workspaceId, done };
      waitIn(queue, performance.now() - began);
      return true;
    },
    heard,
    // Its caller left, or it needed no workspace: the next one with this secret asks.
    end: async () => {
      isOver = true;
      heard(undefined);
    },
  };
});

/** What one server knows and counts, for all its requests. */
export interface Entrance {
  readonly known: KnownCallers;
  readonly counts: Counts;
}
/** So many that wait for one secret count for the line of the one that asks, and any more for the strangers. */
const mostWaiting = 20;

/**
 * Before the database is asked who this is. It can wait for another request with the same secret. If that takes too long, it
 * gives `false`, and whoever asks has to hear that the server is busy. It gives that too if the server has no place for one more.
 */
export async function enterQueue({ known, counts }: Entrance, caller: Caller): Promise<boolean> {
  const { queue, waiting } = known.lineOf(caller);
  return beginInLine(counts, waiting < mostWaiting ? queue : strangers) && turnOfRequest().enter(known, caller);
}

/**
 * What the database said of whoever asks. Nothing: it gave no answer. Outside of a request nobody waits for it. `company` is
 * the one where they count, if that was not known when they came.
 */
export function heardOfCaller(heard: Heard | undefined, company?: string): void {
  if (isInRequest()) {
    turnOfRequest().heard(heard, company);
  }
}
