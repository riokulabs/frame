// The traces that wait to be sent. A tool that is away, or a rush, must not fill the memory of the app.
import type { EndedTrace } from "@unpublished/telemetry";

const mostParts = 10_000;
/** Of those that neither failed nor were slow, so there is always room for the others. */
const mostUsual = 5_000;
const mostAtOnce = 1_000;

export class WaitingTraces {
  #waiting: EndedTrace[] = [];
  /** Also of those that are on their way: they are in the memory until they have arrived. */
  #parts = 0;
  #usual = 0;
  #dropped = 0;
  /** How many have not arrived yet. */
  #left = 0;

  add(ended: EndedTrace): void {
    const count = ended.parts.length;
    if (this.#parts + count > mostParts || (!ended.matters && this.#usual + count > mostUsual)) {
      this.#dropped += 1;
      return;
    }
    this.#count(ended, 1);
    this.#waiting.push(ended);
  }

  /** Without those that are on their way. */
  get size(): number {
    return this.#waiting.length;
  }

  /** The oldest ones, at least one if there is any. Say `done` for them afterwards. */
  next(): readonly EndedTrace[] {
    let parts = 0;
    const end = this.#waiting.findIndex((ended, place) => {
      parts += ended.parts.length;
      return place > 0 && parts > mostAtOnce;
    });
    return this.#waiting.splice(0, end === -1 ? this.#waiting.length : end);
  }

  /** They are on their way no longer. */
  done(traces: readonly EndedTrace[], hasArrived: boolean): void {
    for (const ended of traces) {
      this.#count(ended, -1);
    }
    this.#dropped += hasArrived ? 0 : traces.length;
  }

  /** How many were lost since the last call. */
  lost(): number {
    const dropped = this.#dropped;
    this.#dropped = 0;
    return dropped;
  }

  /** Gives up on all that has not arrived. Gives how many were lost since the last call of `lost`. */
  giveUp(): number {
    return this.lost() + this.#left;
  }

  #count({ parts, matters }: EndedTrace, sign: 1 | -1): void {
    this.#left += sign;
    this.#parts += sign * parts.length;
    this.#usual += matters ? 0 : sign * parts.length;
  }
}
