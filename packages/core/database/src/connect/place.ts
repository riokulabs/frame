// In which queue the code that runs now waits for a connection. A request takes its place along, so nothing between it and
// the pool has to pass it on.
import { AsyncLocalStorage } from "node:async_hooks";
import type { Place, Refused } from "./fair-queue.ts";
import type { SpentTime } from "./spent-time.ts";
import { TextsOfRequest, textRoom } from "./text-room.ts";

interface Standing {
  queue: string | undefined;
  /** It had a connection already, so its work has begun. */
  isFurther: boolean;
  isJob: boolean;
  waitedMs: number;
  refused?: Refused;
  readonly texts: TextsOfRequest;
  /** Where the time of this request goes. Absent for a job, and for the work of the app itself. */
  readonly time: SpentTime | undefined;
}

const standing = new AsyncLocalStorage<Standing>();

/**
 * All that `run` begins shares one place, such as all of one request. It has none until `standIn` names the queue. The long texts
 * that it has read count until `over`, or without it until `run` has ended.
 */
export function withPlace<T>(run: () => T, over?: Promise<void>, time?: SpentTime): T {
  const texts = new TextsOfRequest();
  const end = () => texts.end();
  void over?.then(end);
  let result: T;
  try {
    result = standing.run({ queue: undefined, isFurther: false, isJob: false, waitedMs: 0, texts, time }, run);
  } catch (error) {
    end();
    throw error;
  }
  if (over === undefined && result instanceof Promise) {
    result.then(end, end);
  } else if (over === undefined) {
    end();
  }
  return result;
}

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
  own.texts.moveTo(queue);
}

/**
 * Whether there is room in memory for a question whose long texts have so many bytes. If so, they count until the answer of the
 * request is made, or its try has ended. `loop`: only until the same loop asks for its next page.
 */
export const roomForTexts = (bytes: number, loop?: object): boolean =>
  standing.getStore()?.texts.ask(bytes, loop) ?? true;

/** The loop goes on, so nobody needs its page any more. */
export const leavePage = (loop: object): void => standing.getStore()?.texts.leavePage(loop);

/** The request that runs has made its answer. In place of its questions, this counts until `closed`. */
export const holdAnswer = (bytes: number, closed: Promise<void>): void =>
  standing.getStore()?.texts.answered(bytes, closed);

/** That of the request that runs, if somebody asks for it. */
export const timeOfNow = (): SpentTime | undefined => standing.getStore()?.time;

/** The app has only this company, so nobody else would come in vain. */
export const letHoldAllTexts = (company: string): void => textRoom.letHoldAll(company);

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
