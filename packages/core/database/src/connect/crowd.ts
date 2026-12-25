// Whether so many wait in a queue that whoever comes new would hardly get a connection in time (RFC 64). They hear it
// soon then, in place of waiting in vain.

/** At most so much of the past counts. */
const pastMs = 1000;
/** With a longer probable wait, whoever comes waits shorter. */
const tooLongMs = 1800;
/** Until it is below this again. */
const shortAgainMs = 200;
/** A new queue is judged only after this. */
const youngMs = 200;
/** If nobody at all got a connection for so long, the database may be the cause. */
const standstillMs = 200;

/** When somebody got a connection, in the last second. */
class Turns {
  readonly #at: number[] = [];

  add(now: number): void {
    this.#at.push(now);
    this.#forget(now - pastMs);
  }

  since(from: number): number {
    this.#forget(from);
    return this.#at.length;
  }

  #forget(before: number): void {
    const kept = this.#at.findIndex((at) => at >= before);
    this.#at.splice(0, kept === -1 ? this.#at.length : kept);
  }
}

/** Over all queues. After a standstill, nobody is refused early for a second: until then, each estimate is far too long. */
export class Evenness {
  #lastTurn: number;
  #standstillEnded: number;

  constructor(now: number) {
    this.#lastTurn = now;
    this.#standstillEnded = now;
  }

  turn(now: number): void {
    if (now - this.#lastTurn > standstillMs) {
      this.#standstillEnded = now;
    }
    this.#lastTurn = now;
  }

  holds(now: number): boolean {
    return now - this.#lastTurn <= standstillMs && now - this.#standstillEnded >= pastMs;
  }
}

/** Of one queue. */
export class Crowd {
  readonly #turns = new Turns();
  /** Since when somebody waits at every moment. */
  #since: number | undefined;
  #isCrowded = false;

  /** After each change of how many wait. */
  waiting(count: number, now: number): void {
    if (count === 0) {
      this.#since = undefined;
      this.#isCrowded = false;
    } else {
      this.#since ??= now;
    }
  }

  turn(now: number): void {
    this.#turns.add(now);
  }

  /** Whether whoever comes now, behind `count` others, waits shorter. */
  isCrowded(count: number, now: number, isEven: boolean): boolean {
    if (this.#since === undefined || !isEven) {
      this.#isCrowded = false;
      return false;
    }
    const since = Math.max(this.#since, now - pastMs);
    if (now - this.#since < youngMs) {
      return false;
    }
    const probableMs = (count * (now - since)) / Math.max(1, this.#turns.since(since));
    this.#isCrowded = this.#isCrowded ? probableMs >= shortAgainMs : probableMs > tooLongMs;
    return this.#isCrowded;
  }
}
