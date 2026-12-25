// Counts the requests of each caller in the memory of this server, in windows that slide.
import type { RequestLimit } from "./read-limit.ts";

export type Counted =
  | {
      /** Takes the request out of the count again. Only the first call does something. */
      readonly giveBack: () => void;
      readonly retryAfterSeconds?: undefined;
    }
  /** Over the limit, so it was not counted. After these seconds, the next one can pass. */
  | { readonly retryAfterSeconds: number; readonly giveBack?: undefined };

export interface RequestCounts {
  /** Each limit needs keys of its own. Takes the place at once, so of many requests together only as many pass as may. */
  count(key: string, limit: RequestLimit): Counted;
}

/**
 * A window has this many steps. All of a step leave the window together, once the last of them could be old enough. So a
 * limit is never passed, and a place becomes free at most a twentieth of the window later than it could.
 */
const steps = 20;

/** A step and its requests, and so on, the oldest first. One list of numbers takes half the memory of a `Map`. */
type Steps = number[];

/** Of more callers than `mostCallers`, those that were quiet longest are forgotten. */
export function makeRequestCounts(now: () => number, mostCallers = 100_000): RequestCounts {
  const callers = new Map<string, Steps>(); // In the order in which they last asked.
  const stepsOf = (key: string): Steps => {
    const known = callers.get(key) ?? [];
    callers.delete(key);
    callers.set(key, known);
    if (callers.size > mostCallers) {
      const [quietest = key] = callers.keys();
      callers.delete(quietest);
    }
    return known;
  };
  return {
    count(key, { most, milliseconds }) {
      const time = now();
      const width = milliseconds / steps;
      const current = Math.floor(time / width);
      const known = stepsOf(key);
      while (known[0] !== undefined && known[0] < current - steps) {
        known.splice(0, 2);
      }
      const sum = known.reduce((total, requests, index) => (index % 2 === 1 ? total + requests : total), 0);
      if (sum >= most) {
        const free = (stepThatFrees(known, sum - most) + steps + 1) * width;
        return { retryAfterSeconds: Math.max(1, Math.ceil((free - time) / 1_000)) };
      }
      add(known, current, 1);
      let isTaken = true;
      return {
        giveBack() {
          if (isTaken) {
            isTaken = false;
            add(known, current, -1);
          }
        },
      };
    },
  };
}

/** Does nothing if a request is given back whose step has left the window. */
function add(known: Steps, step: number, requests: 1 | -1): void {
  // Steps stand at the even places. The one that is looked for is nearly always the last.
  let at = known.length - 2;
  while (at >= 0 && known[at] !== step) {
    at -= 2;
  }
  const before = known[at + 1];
  if (at >= 0 && before !== undefined) {
    known[at + 1] = before + requests;
  } else if (requests === 1) {
    known.push(step, 1);
  }
}

/** The step after whose end more than `tooMany` requests are gone. */
function stepThatFrees(known: Steps, tooMany: number): number {
  let gone = 0;
  let step = 0;
  for (let at = 0; at < known.length && gone <= tooMany; at += 2) {
    step = known[at] ?? step;
    gone += known[at + 1] ?? 0;
  }
  return step;
}
