// The time of the database, without asking for each change. Otherwise each server would write its own time, and one whose
// clock is an hour behind would put new records behind older ones.
import { busy } from "../transaction/transaction.ts";

export interface ClockLimits {
  /** An answer that took longer does not count: nobody knows when the time in it was read. */
  readonly answerMs: number;
  /** If the counter and the clock of this computer differ by more, somebody moved the clock, or the computer slept. */
  readonly driftMs: number;
  /** For so long a call waits for the time after that. */
  readonly waitMs: number;
}
export const usualClockLimits: ClockLimits = { answerMs: 500, driftMs: 1000, waitMs: 2000 };
/** One alone could have been slow by chance. */
const questions = 3;

export interface ClockOptions {
  /** Asks the database, in milliseconds since 1970. It has to end by itself: the next question waits for it. */
  readonly ask: () => Promise<number>;
  /** The best answer that there was took longer than an answer should. So the time can be wrong by half of that. */
  readonly onSlow: (tookMs: number) => void;
}

interface Reading {
  /** What the database said, and what the counter and the clock of this computer said in the middle of the question. */
  readonly moment: number;
  readonly counter: number;
  readonly clock: number;
  readonly tookMs: number;
}

export class DatabaseClock {
  readonly #options: ClockOptions;
  readonly #limits: ClockLimits;
  #last: Reading | undefined;
  #asking: Promise<void> | undefined;

  constructor(options: ClockOptions, limits: ClockLimits = usualClockLimits) {
    this.#options = options;
    this.#limits = limits;
  }

  /** Before anything is saved. Rejects if the database gives no answer at all. */
  start(): Promise<void> {
    this.#asking ??= this.#askSeveral().finally(() => {
      this.#asking = undefined;
    });
    return this.#asking;
  }

  /** With each sign of life. A slow answer is dropped, and the last one goes on. */
  async renew(): Promise<void> {
    const reading = await this.#read();
    if (reading.tookMs <= this.#limits.answerMs) {
      this.#last = reading;
    }
  }

  /** Nothing, if `now` can be called at once. After a jump, all that wait ask together, and reject if it takes too long. */
  ready(): Promise<void> | undefined {
    return this.#isRight() ? undefined : this.#wait();
  }

  /** Throws after a jump. Call `ready` first. */
  now(): Date {
    if (this.#last === undefined || !this.#isRight()) {
      throw busy();
    }
    return new Date(Math.round(this.#last.moment + performance.now() - this.#last.counter));
  }

  /** The counter runs on evenly, whatever somebody does to the clock. */
  #isRight(): boolean {
    if (this.#last === undefined) {
      return false;
    }
    const { counter, clock } = this.#last;
    return Math.abs(performance.now() - counter - (Date.now() - clock)) <= this.#limits.driftMs;
  }

  async #wait(): Promise<void> {
    const late = Promise.withResolvers<void>();
    const limit = setTimeout(late.resolve, this.#limits.waitMs);
    // What it rejects with does not matter: whoever waits hears the same for each reason.
    await Promise.race([this.start().catch(() => {}), late.promise]);
    clearTimeout(limit);
    if (!this.#isRight()) {
      throw busy();
    }
  }

  /** One after the other, and the quickest answer counts, whatever it took: there is no last one that is right. */
  async #askSeveral(): Promise<void> {
    let best: Reading | undefined;
    let failed: unknown;
    for (let count = 0; count < questions; count += 1) {
      try {
        const reading = await this.#read();
        if (best === undefined || reading.tookMs < best.tookMs) {
          best = reading;
          this.#last = reading;
        }
      } catch (error) {
        failed = error;
      }
    }
    if (best === undefined) {
      throw failed;
    }
    if (best.tookMs > this.#limits.answerMs) {
      this.#options.onSlow(best.tookMs);
    }
  }

  async #read(): Promise<Reading> {
    const [counter, clock] = [performance.now(), Date.now()];
    const moment = await this.#options.ask();
    const tookMs = performance.now() - counter;
    return { moment, counter: counter + tookMs / 2, clock: clock + tookMs / 2, tookMs };
  }
}
