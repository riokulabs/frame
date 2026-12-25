// In which queue the code that runs now waits for a connection. A request takes its place along, so nothing between it and
// the pool has to pass it on.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Place } from "./fair-queue.ts";

interface Standing {
  queue: string | undefined;
  /** It had a connection already, so its work has begun. */
  isFurther: boolean;
}

const standing = new AsyncLocalStorage<Standing>();

/** All that `run` begins shares one place, such as all of one request. It has none until `standIn` names the queue. */
export const withPlace = <T>(run: () => T): T => standing.run({ queue: undefined, isFurther: false }, run);

/** From now on, the request that runs waits in this queue. Call it again when more is known of whoever asks. */
export function standIn(queue: string): void {
  const own = standing.getStore();
  if (own === undefined) {
    throw new TypeError("Only code inside withPlace has a place in a queue.");
  }
  own.queue = queue;
}

export function placeOfNow(): Place | undefined {
  const own = standing.getStore();
  return own?.queue === undefined ? undefined : { queue: own.queue, isFurther: own.isFurther };
}

/** The code that runs now has a connection. */
export function hasBegun(): void {
  const own = standing.getStore();
  if (own !== undefined) {
    own.isFurther = true;
  }
}
