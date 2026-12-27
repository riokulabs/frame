// Where the time of a request goes: waiting for a connection, the database, what its code measures, and the rest. Each moment
// counts once, so the parts are the whole time together, also if things run beside each other.
import { performance } from "node:perf_hooks";

export type SpentOn = "database" | "waited";
/** In whole milliseconds. The first is the sum of the next four. */
export interface Spent {
  readonly ms: number;
  readonly waited: number;
  readonly database: number;
  readonly measured: number;
  /** The name with the largest part of `measured`. */
  readonly longest?: string;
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

/** What the code measures now. The latest gets the moment, so of one inside another it is the inner one. */
interface Measured {
  readonly name: string;
  before: Measured | undefined;
  after?: Measured | undefined;
}

export class SpentTime {
  readonly #source: TimeSource;
  readonly #parts = { waited: 0, database: 0, measured: 0, rest: 0 };
  /** How many of each are going on now. */
  readonly #open = { waited: 0, database: 0 };
  #latest: Measured | undefined;
  readonly #byName = new Map<string, number>();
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

  /** The code of the app says that this is what takes the time now. */
  measure(name: string): () => void {
    const one: Measured = { name, before: undefined };
    return this.#during((by) => (by === 1 ? this.#add(one) : this.#remove(one)));
  }

  #add(one: Measured): void {
    one.before = this.#latest;
    if (this.#latest !== undefined) {
      this.#latest.after = one;
    }
    this.#latest = one;
  }

  /** Not always the latest: they can run beside each other. */
  #remove({ before, after }: Measured): void {
    if (before !== undefined) {
      before.after = after;
    }
    if (after === undefined) {
      this.#latest = before;
    } else {
      after.before = before;
    }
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

  /** The whole time until now, or until its end, with its fraction. */
  get tookMs(): number {
    return Object.values(this.#parts).reduce((sum, part) => sum + part, 0);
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
    // The rest takes what the others lost by rounding, so that the sum is right.
    const ms = Math.max(Math.round(this.tookMs), waited + database + measured);
    const rest = ms - waited - database - measured;
    const [longest] = [...this.#byName].reduce((one, other) => (other[1] > one[1] ? other : one), ["", 0]);
    return {
      ...{ ms, waited, database, measured, rest },
      ...(measured > 0 && { longest }),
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
      this.#give(now - this.#since);
    }
    this.#since = now;
  }

  /** To the first of these that is going on. */
  #give(ms: number): void {
    if (this.#open.database > 0) {
      this.#parts.database += ms;
    } else if (this.#open.waited > 0) {
      this.#parts.waited += ms;
    } else if (this.#latest === undefined) {
      this.#parts.rest += ms;
    } else {
      const { name } = this.#latest;
      this.#parts.measured += ms;
      this.#byName.set(name, (this.#byName.get(name) ?? 0) + ms);
    }
  }

  #countBusy(): void {
    if (!this.#isOver && this.#pauses === 0) {
      const now = this.#source.busy();
      this.#busy += now - this.#busySince;
      this.#busySince = now;
    }
  }
}
