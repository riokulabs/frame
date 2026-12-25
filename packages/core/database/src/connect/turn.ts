// How long a call waits for a connection, and what it hears when it gets none (RFC 16 rules 5 and 6).
import { busy, type DatabaseError, isAway, isFull, unavailable } from "../transaction/transaction.ts";
import type { Said } from "./question.ts";

const askMs = 1000;
const giveUpMs = 2000;
const shortMs = 200;

export interface Turn {
  /** Aborted when the call waits no longer. Its reason is what the call throws. */
  readonly signal: AbortSignal;
  /** It has a connection now, so its time does not count. */
  hold(): void;
  /** The connection broke, or there was none. Whether there is time for another one. */
  retry(error: DatabaseError): boolean;
  end(): void;
}

export interface Asking {
  /** The question of rule 5. */
  readonly ask: () => Promise<Said>;
  /** What the server said by itself, as long as every try to connect fails. Then nobody asks. */
  readonly known: () => Said | undefined;
}

/**
 * Whoever ends one of `stops` ends the waiting too. `waitedMs`: so much of its time is over already. `isShort`: so many
 * wait that it would hardly get a connection. Others just got theirs, so the server answers.
 */
export function turnOf(
  { ask, known }: Asking,
  stops: readonly AbortSignal[],
  { waitedMs = 0, isShort = false }: { readonly waitedMs?: number; readonly isShort?: boolean } = {},
): Turn {
  const leftMs = Math.max(0, giveUpMs - waitedMs);
  const over = new AbortController();
  /** Of the question, as long as this call waits for its answer or counts on it. */
  let asking: Promise<Said> | undefined;
  let said: Said = { answers: isShort };
  let last: DatabaseError | undefined;
  let [isHeld, isDue, isLate] = [false, false, false];

  const askNow = () => {
    if (known() !== undefined) {
      return;
    }
    const own = ask();
    asking = own;
    void own.then((heard) => {
      if (asking === own) {
        said = heard;
      }
    });
  };
  const askNoLonger = () => {
    asking = undefined;
  };
  const verdict = () => {
    // What the server said to this call itself says more than that it answers.
    if (isAway(last?.cause) && !isFull(last?.cause)) {
      return unavailable(last?.cause);
    }
    const { answers, cause } = known() ?? said;
    return answers ? busy() : unavailable(cause);
  };
  const due = setTimeout(
    () => {
      isDue = true;
      if (!isHeld) {
        askNow();
      }
    },
    Math.max(0, askMs - waitedMs),
  );
  const late = setTimeout(
    () => {
      isLate = true;
      if (!isHeld) {
        over.abort(verdict());
        askNoLonger();
      }
    },
    isShort ? Math.min(shortMs, leftMs) : leftMs,
  );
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
