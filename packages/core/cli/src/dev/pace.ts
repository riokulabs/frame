// How long a change has to be quiet before the app starts again. An app that writes its own files does not start for ever, and
// keeps nobody else's save waiting (RFC 55 rules 14 and 15).

/** All in milliseconds. */
const usualQuiet = 100;
const slowedQuiet = 10_000;
/** From the first change, also if there is always one more. */
const longestWait = 2_000;
const within = 10_000;
const untilNormal = 60_000;
const mostRounds = 5;

/** `now` is always given from outside, and only ever rises. */
export class Pace {
  readonly #rounds: { readonly files: readonly string[]; readonly at: number }[] = [];
  /** Each file that is slowed, and when it changed last. */
  readonly #slowed = new Map<string, number>();

  /** The file has changed. */
  isSlowed(file: string, now: number): boolean {
    const last = this.#slowed.get(file);
    if (last === undefined) {
      return false;
    }
    if (now - last > untilNormal) {
      this.#slowed.delete(file);
      return false;
    }
    this.#slowed.set(file, now);
    return true;
  }

  /** A round begins because of these files. Gives those that are slowed from now on. */
  begins(files: readonly string[], now: number): readonly string[] {
    this.#rounds.push({ files, at: now });
    while ((this.#rounds[0]?.at ?? now) < now - within) {
      this.#rounds.shift();
    }
    const found = files.filter(
      (file) =>
        !this.#slowed.has(file) && this.#rounds.filter((round) => round.files.includes(file)).length >= mostRounds,
    );
    for (const file of found) {
      this.#slowed.set(file, now);
    }
    return found;
  }
}

/** From the first change until a round takes it up. */
export class Waiting {
  readonly #pace: Pace;
  /** The first change of a file that is not slowed. */
  #first: number | undefined;
  /** The round begins then, if nothing more comes. */
  until = Number.POSITIVE_INFINITY;

  constructor(pace: Pace) {
    this.#pace = pace;
  }

  changed(files: readonly string[], now: number): void {
    const others = files.filter((file) => !this.#pace.isSlowed(file, now));
    if (others.length > 0) {
      this.#first ??= now;
      this.until = Math.min(now + usualQuiet, this.#first + longestWait);
    } else if (this.#first === undefined) {
      this.until = now + slowedQuiet;
    }
  }
}
