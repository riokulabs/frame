// In which queue the code that runs now waits for a connection. A request takes its place along, so nothing between it and
// the pool has to pass it on.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Place, Refused } from "./fair-queue.ts";

interface Standing {
  queue: string | undefined;
  /** It had a connection already, so its work has begun. */
  isFurther: boolean;
  isJob: boolean;
  waitedMs: number;
  refused?: Refused;
}

const standing = new AsyncLocalStorage<Standing>();

/** All that `run` begins shares one place, such as all of one request. It has none until `standIn` names the queue. */
export const withPlace = <T>(run: () => T): T =>
  standing.run({ queue: undefined, isFurther: false, isJob: false, waitedMs: 0 }, run);

/**
 * From now on, the request that runs waits in this queue. Call it again when more is known of whoever asks. `waitedMs`: for
 * so long it has waited already, before its first connection. `asJob`: behind the requests in this queue.
 */
export function standIn(
  queue: string,
  { waitedMs = 0, asJob = false }: { readonly waitedMs?: number; readonly asJob?: boolean } = {},
): void {
  const own = standing.getStore();
  if (own === undefined) {
    throw new TypeError("Only code inside withPlace has a place in a queue.");
  }
  own.queue = queue;
  own.isJob = asJob;
  own.waitedMs = waitedMs;
}

export function placeOfNow(): Place | undefined {
  const own = standing.getStore();
  if (own?.queue === undefined) {
    return undefined;
  }
  const { queue, isFurther, isJob, waitedMs } = own;
  return {
    ...{ queue, isFurther, isJob, waitedMs },
    onRefused(refused) {
      own.refused = refused;
    },
  };
}

/** In which queue the code that runs now waits. Nothing for the work of the app itself. */
export const queueOfNow = (): string | undefined => standing.getStore()?.queue;

/** For a request that was refused before it reached the pool, because it waited too long for something else. */
export function refuseNow(refused: Refused): void {
  const own = standing.getStore();
  if (own !== undefined) {
    own.refused = refused;
  }
}

/** Why the request that runs got no connection, if that was so. */
export const refusedOfNow = (): Refused | undefined => standing.getStore()?.refused;

/** The code that runs now has a connection. */
export function hasBegun(): void {
  const own = standing.getStore();
  if (own !== undefined) {
    own.isFurther = true;
    own.waitedMs = 0;
    delete own.refused;
  }
}
