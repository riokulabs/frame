// Where the time of a request goes: waiting for a connection, the database, what its code measures, and the rest. Each moment
// counts once, so the parts are the whole time together, also if things run beside each other.
import { performance } from "node:perf_hooks";

export type SpentOn = "database" | "waited" | "measured";
/** In whole milliseconds. The first is the sum of the next four. */
export interface Spent {
  readonly ms: number;
  readonly waited: number;
  readonly database: number;
  readonly measured: number;
  readonly rest: number;
  /** For so long the process was computing in this time, for this request or for others. */
  readonly busy: number;
  /** How many calls of `data`. */
  readonly questions: number;
}
export interface TimeSource {
  /** In milliseconds. It never goes back. */
  now(): number;
  /** For how many milliseconds the process has been computing since it began. */
  busy(): number;
}
const ofProcess: TimeSource = {
  now: () => performance.now(),
  busy: () => performance.eventLoopUtilization().active,
};

/** The first of these that is going on gets the moment. */
const order = ["database", "waited", "measured"] as const;

export class SpentTime {
  readonly #source: TimeSource;
  readonly #parts = { waited: 0, database: 0, measured: 0, rest: 0 };
  /** How many of each are going on now. */
  readonly #open = { waited: 0, database: 0, measured: 0 };
  #since: number;
  #busySince: number;
  #busy = 0;
  #pauses = 0;
  #questions = 0;
  #isOver = false;

  constructor(source: TimeSource = ofProcess) {
    this.#source = source;
    this.#since = source.now();
    this.#busySince = source.busy();
  }

  /** Something begins. Call what it gives when it has ended; a second call does nothing. */
  begin(on: SpentOn): () => void {
    return this.#during((by) => {
      this.#open[on] += by;
    });
  }

  /** What follows does not count, such as while the sender is still sending. Call what it gives when it is over. */
  pause(): () => void {
    this.#countBusy();
    return this.#during((by) => {
      this.#pauses += by;
      this.#busySince = this.#source.busy();
    });
  }

  asks(): void {
    this.#questions += 1;
  }

  /** Nothing that comes later counts. */
  end(): Spent {
    this.#count();
    this.#countBusy();
    this.#isOver = true;
    const [waited, database, measured] = [
      Math.round(this.#parts.waited),
      Math.round(this.#parts.database),
      Math.round(this.#parts.measured),
    ];
    const whole = Object.values(this.#parts).reduce((sum, part) => sum + part, 0);
    // The rest takes what the others lost by rounding, so that the sum is right.
    const ms = Math.max(Math.round(whole), waited + database + measured);
    const rest = ms - waited - database - measured;
    return {
      ...{ ms, waited, database, measured, rest },
      busy: Math.min(Math.round(this.#busy), ms),
      questions: this.#questions,
    };
  }

  #during(change: (by: 1 | -1) => void): () => void {
    this.#count();
    change(1);
    let hasEnded = false;
    return () => {
      if (!hasEnded) {
        hasEnded = true;
        this.#count();
        change(-1);
      }
    };
  }

  /** Gives the time since the last change to what was going on. */
  #count(): void {
    const now = this.#source.now();
    if (!this.#isOver && this.#pauses === 0) {
      this.#parts[order.find((part) => this.#open[part] > 0) ?? "rest"] += now - this.#since;
    }
    this.#since = now;
  }

  #countBusy(): void {
    if (!this.#isOver && this.#pauses === 0) {
      const now = this.#source.busy();
      this.#busy += now - this.#busySince;
      this.#busySince = now;
    }
  }
}
