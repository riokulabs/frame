// How long a call waits for a connection, and what it hears when it gets none (RFC 16 rules 5 and 6).
import { busy, type DatabaseError, isAway, isFull, unavailable } from "../transaction/transaction.ts";
import type { Said } from "./question.ts";

const askMs = 1000;
const giveUpMs = 2000;

export interface Turn {
  /** Aborted when the call waits no longer. Its reason is what the call throws. */
  readonly signal: AbortSignal;
  /** It has a connection now, so its time does not count. */
  hold(): void;
  /** The connection broke, or there was none. Whether there is time for another one. */
  retry(error: DatabaseError): boolean;
  end(): void;
}

/** Whoever ends one of `stops` ends the waiting too. `ask` is the question of rule 5. */
export function turnOf(ask: (signal: AbortSignal) => Promise<Said>, stops: readonly AbortSignal[]): Turn {
  const over = new AbortController();
  /** Of the question, as long as this call waits for its answer or counts on it. */
  let asking: AbortController | undefined;
  let said: Said = { answers: false };
  let last: DatabaseError | undefined;
  let [isHeld, isDue, isLate] = [false, false, false];

  const askNow = () => {
    const own = new AbortController();
    asking = own;
    void ask(own.signal).then((heard) => {
      if (asking === own) {
        said = heard;
      }
    });
  };
  const askNoLonger = () => {
    asking?.abort();
    asking = undefined;
  };
  const verdict = () => {
    // What the server said to this call itself says more than that it answers.
    if (isAway(last?.cause) && !isFull(last?.cause)) {
      return unavailable(last?.cause);
    }
    return said.answers ? busy() : unavailable(said.cause);
  };
  const due = setTimeout(() => {
    isDue = true;
    if (!isHeld) {
      askNow();
    }
  }, askMs);
  const late = setTimeout(() => {
    isLate = true;
    if (!isHeld) {
      over.abort(verdict());
      askNoLonger();
    }
  }, giveUpMs);
  const stop = () => {
    over.abort(stops.find(({ aborted }) => aborted)?.reason);
    askNoLonger();
  };
  for (const signal of stops) {
    signal.addEventListener("abort", stop);
  }
  if (stops.some(({ aborted }) => aborted)) {
    stop();
  }
  return {
    signal: over.signal,
    hold() {
      isHeld = true;
      askNoLonger();
    },
    retry(error) {
      isHeld = false;
      last = error;
      if (isDue && !isLate && asking === undefined) {
        askNow();
      }
      return !isLate;
    },
    end() {
      clearTimeout(due);
      clearTimeout(late);
      askNoLonger();
      for (const signal of stops) {
        signal.removeEventListener("abort", stop);
      }
    },
  };
}
