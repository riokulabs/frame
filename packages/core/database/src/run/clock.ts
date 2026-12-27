// The time of the database, without asking for each change. Otherwise each server would write its own time, and one whose
// clock is an hour behind would put new records behind older ones.
import { randomUUIDv7 } from "node:crypto";
import { type Database, type Engine, poolOf } from "../connect/connect.ts";
import { busy, unavailable } from "../transaction/transaction.ts";
import type { ServerAccess } from "./fits.ts";
import { readAsApp } from "./journal.ts";

export interface ClockLimits {
  /** An answer that took longer does not count: nobody knows when the time in it was read. */
  readonly answerMs: number;
  /** If the counter and the clock of this computer differ by more, somebody moved the clock, or the computer slept. */
  readonly driftMs: number;
  /** For so long a call waits for the time after that. */
  readonly waitMs: number;
}
export const usualClockLimits: ClockLimits = { answerMs: 500, driftMs: 1000, waitMs: 2000 };
/** At most so many: one alone could have been slow by chance. */
const questions = 3;

export interface ClockOptions {
  /**
   * Asks the database, in milliseconds since 1970. It has to end by itself: the next question waits for it.
   * `isFirst`: it never had an answer, so the app is only starting.
   */
  readonly ask: (isFirst: boolean) => Promise<number>;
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
    const reading = await this.#read(false);
    if (this.#isQuick(reading)) {
      this.#last = reading;
    }
  }

  /** Nothing, if `now` can be called at once. After a jump, all that wait ask together, and reject if it takes too long. */
  ready(): Promise<void> | undefined {
    return this.isRight ? undefined : this.#wait();
  }

  /** Throws after a jump. Call `ready` first. */
  now(): Date {
    if (this.#last === undefined || !this.isRight) {
      throw busy();
    }
    return new Date(Math.round(this.#last.moment + performance.now() - this.#last.counter));
  }

  /** Whether `now` can be called. The counter runs on evenly, whatever somebody does to the clock. */
  get isRight(): boolean {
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
    if (!this.isRight) {
      throw busy();
    }
  }

  /**
   * One after the other. The first quick answer counts at once. If all are slow, the quickest of them counts, because there
   * is no last one that is right. Until then nobody gets a time: the next answer may be better.
   */
  async #askSeveral(): Promise<void> {
    let best: Reading | undefined;
    let failed: unknown;
    const isFirst = this.#last === undefined;
    for (let count = 0; count < questions && !this.#isQuick(best); count += 1) {
      try {
        const reading = await this.#read(isFirst);
        best = best === undefined || reading.tookMs < best.tookMs ? reading : best;
      } catch (error) {
        failed = error;
      }
    }
    if (best === undefined) {
      throw failed;
    }
    this.#last = best;
    if (!this.#isQuick(best)) {
      this.#options.onSlow(best.tookMs);
    }
  }

  #isQuick(reading: Reading | undefined): boolean {
    return reading !== undefined && reading.tookMs <= this.#limits.answerMs;
  }

  async #read(isFirst: boolean): Promise<Reading> {
    const [counter, clock] = [performance.now(), Date.now()];
    const moment = await this.#options.ask(isFirst);
    const tookMs = performance.now() - counter;
    return { moment, counter: counter + tookMs / 2, clock: clock + tookMs / 2, tookMs };
  }
}

// As milliseconds since 1970, whatever the time zone of the server is.
const questionOf: Readonly<Record<Engine, string>> = {
  postgres: "SELECT CAST(EXTRACT(EPOCH FROM clock_timestamp()) * 1000 AS bigint) AS now",
  mariadb: "SELECT TIMESTAMPDIFF(MICROSECOND, '1970-01-01', UTC_TIMESTAMP(3)) DIV 1000 AS now",
};
const longestQuestion = 10_000;

/**
 * At the start it asks over the first connection, which nobody else needs yet. After that over the one of the signs of
 * life, so it also works while all others are taken.
 */
export const clockOf = (database: Database, onSlow: ClockOptions["onSlow"]): DatabaseClock =>
  new DatabaseClock({
    onSlow,
    async ask(isFirst) {
      const giveUp = new AbortController();
      const limit = setTimeout(() => giveUp.abort(unavailable()), longestQuestion).unref();
      const pool = poolOf(database);
      const way: ServerAccess["pool"] = {
        use: (run) => (isFirst ? pool.use(run, giveUp.signal) : pool.useBeside(run, giveUp.signal)),
      };
      try {
        const { rows } = await readAsApp(way, database.engine, (query) => query(questionOf[database.engine], []));
        const now = Number(rows[0]?.["now"]);
        if (!Number.isSafeInteger(now)) {
          throw new TypeError("The database did not say what time it is.");
        }
        return now;
      } finally {
        clearTimeout(limit);
      }
    },
  });

/** A new ID (UUID version 7) with this time in it. Lists are sorted by the ID if nobody says otherwise. */
export function newIdAt(moment: Date): string {
  const time = moment.getTime().toString(16).padStart(12, "0");
  return `${time.slice(0, 8)}-${time.slice(8)}${randomUUIDv7().slice(13)}`;
}
