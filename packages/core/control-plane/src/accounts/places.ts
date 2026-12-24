// Lets only so many hashes of passwords be computed at the same time in a process (RFC 52 rule 18).

/** Node.js has 4 threads for this and for everything else of the kind. */
const mostAtWork = 3;
const mostWaiting = 60;
const mostOfAddress = 3;
const mostOfSender = 10;

export class Places {
  #atWork = 0;
  readonly #waiting: (() => void)[] = [];
  /** How many places somebody has, at work or waiting. */
  readonly #taken = new Map<string, number>();

  /** Does the work when it is its turn: the one that waited longest is next. `undefined`: no place was left, and nothing was done. */
  async during<T extends object>(address: string, sender: string, work: () => Promise<T>): Promise<T | undefined> {
    const shares = [
      [`address ${address}`, mostOfAddress],
      [`sender ${sender}`, mostOfSender],
    ] as const;
    const isFull = this.#atWork + this.#waiting.length >= mostAtWork + mostWaiting;
    if (isFull || shares.some(([who, most]) => (this.#taken.get(who) ?? 0) >= most)) {
      return undefined;
    }
    for (const [who] of shares) {
      this.#taken.set(who, (this.#taken.get(who) ?? 0) + 1);
    }
    if (this.#atWork < mostAtWork) {
      this.#atWork += 1;
    } else {
      // Whoever ends gives its place to this one, so nobody who comes in between can take it.
      await new Promise<void>((goOn) => this.#waiting.push(goOn));
    }
    try {
      return await work();
    } finally {
      for (const [who] of shares) {
        const left = (this.#taken.get(who) ?? 0) - 1;
        left > 0 ? this.#taken.set(who, left) : this.#taken.delete(who);
      }
      const next = this.#waiting.shift();
      if (next === undefined) {
        this.#atWork -= 1;
      } else {
        next();
      }
    }
  }
}
