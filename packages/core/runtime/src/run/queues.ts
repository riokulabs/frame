// In which queue for the database a request waits, from its first look at the sign-in to its end (RFC 64).
import { type Caller, type Heard, type KnownCallers, type Turn, WaitedTooLong } from "@unpublished/control-plane";
import {
  holdAnswer,
  newSignIns,
  refuseNow,
  type SpentTime,
  standIn,
  strangers,
  withPlace,
} from "@unpublished/database";
import type { Counts } from "./in-progress.ts";
import { togetherNow } from "./look.ts";
import { isInRequest, perRequest } from "./request-context.ts";
import { beginInLine, movePlaceTo } from "./request-place.ts";

interface AnswerOnItsWay {
  /** Fulfilled when nothing more of it is sent. */
  readonly closed: Promise<void>;
  /** Fulfilled when the code of the request has ended, or its time is over. */
  readonly over: Promise<void>;
  onWhole(listener: (bytes: number) => void): void;
  /** Where its time goes. */
  readonly time?: SpentTime;
}

/** Until more is known, whoever asks is a stranger. Once its answer is made, that is what a request has in memory. */
export const asStranger = <T>(run: () => T, request?: AnswerOnItsWay): T =>
  withPlace(
    () => {
      standIn(strangers);
      request?.onWhole((bytes) => holdAnswer(bytes, request.closed));
      return run();
    },
    request?.over,
    request?.time,
  );

/** For the database, and with its place in the server. */
function waitIn(line: string, waitedMs = 0): void {
  standIn(line, { waitedMs });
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

interface Entered {
  readonly known: KnownCallers;
  readonly caller: Caller;
  readonly turn: Turn;
}
const turnOfRequest = perRequest((signal) => {
  let entered: Entered | undefined;
  let isOver = false;
  const heard = (answer: Heard | undefined, company?: string): void => {
    if (entered === undefined) {
      return; // It has no sign-in, or the answer was there already.
    }
    const { caller, turn } = entered;
    entered = undefined;
    turn.done(answer, company);
    if (answer !== undefined) {
      waitIn(answer === "counts" ? (company ?? caller.workspaceId) : strangers);
    }
  };
  const own = {
    async enter(known: KnownCallers, caller: Caller): Promise<boolean> {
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
      if (isOver) {
        turn.done(undefined); // It ended while it waited, and nobody else would give its turn back.
        signal.throwIfAborted();
        return false;
      }
      entered = { known, caller, turn };
      waitIn(turn.queue, performance.now() - began);
      return true;
    },
    /** Its names can mean another company than the one that is remembered. Then nothing is known of them. */
    async arriveAt(company: string): Promise<boolean> {
      const remembered = entered?.turn.remembered;
      const isOther = remembered !== undefined && !remembered.hasEnded && remembered.company !== company;
      if (entered === undefined || !isOther) {
        return true; // Also with one that is remembered as ended. It stands with the strangers until its member is found.
      }
      const { known, caller, turn } = entered;
      entered = undefined;
      turn.done(undefined);
      known.forget(caller, remembered);
      waitIn(lineFor(known, caller));
      if (!(await own.enter(known, caller))) {
        return false;
      }
      // Once only. If the names mean yet another one, the database still says who belongs where.
      const again = entered as Entered | undefined;
      if (again?.turn.remembered !== undefined && again.turn.remembered.company !== company) {
        waitIn(strangers);
      }
      return true;
    },
    heard,
    // Its caller left, or it needed no workspace: the next one with this secret asks.
    end: async () => {
      isOver = true;
      heard(undefined);
    },
  };
  return own;
});

/** What one server knows and counts, for all its requests. */
export interface Entrance {
  readonly known: KnownCallers;
  readonly counts: Counts;
}
/** So many that wait for one secret count for the line of the one that asks, and any more for the strangers. */
const mostWaiting = 20;

/** Until it is known who this is. */
function lineFor(known: KnownCallers, caller: Caller): string {
  const { queue, waiting } = known.lineOf(caller);
  return waiting < mostWaiting ? queue : strangers;
}

/**
 * Before the database is asked who this is. It can wait for another request with the same secret. If that takes too long, it
 * gives `false`, and whoever asks has to hear that the server is busy. It gives that too if the server has no place for one more.
 */
export async function enterQueue({ known, counts }: Entrance, caller: Caller): Promise<boolean> {
  if (togetherNow() !== undefined) {
    return true; // It stands in the line of its company from the beginning.
  }
  return beginInLine(counts, lineFor(known, caller)) && turnOfRequest().enter(known, caller);
}

/**
 * Before the database is asked whether they are a member of this company, which the names of the request mean now. Like
 * `enterQueue`, it can wait, and gives `false` if that takes too long.
 */
export const arriveAt = async (company: string): Promise<boolean> =>
  !isInRequest() || togetherNow() !== undefined || turnOfRequest().arriveAt(company);

/**
 * What the database said of whoever asks. Nothing: it gave no answer. Outside of a request nobody waits for it. `company` is
 * the one where they count, if that was not known when they came.
 */
export function heardOfCaller(heard: Heard | undefined, company?: string): void {
  if (isInRequest() && togetherNow() === undefined) {
    turnOfRequest().heard(heard, company);
  }
}
