// How long a change has to be quiet before the app starts again. An app that writes its own files does not start for ever
// (RFC 55 rules 14 and 15).

/** All in milliseconds. */
const usualQuiet = 100;
const slowedQuiet = 10_000;
const within = 10_000;
const untilNormal = 60_000;
const mostRounds = 5;

/** `now` is always given from outside, and only ever rises. */
export class Pace {
  readonly #rounds: { readonly files: readonly string[]; readonly at: number }[] = [];
  /** Each file that is slowed, and when it changed last. */
  readonly #slowed = new Map<string, number>();

  /** How long it has to be quiet after a change of these files. */
  quietAfter(files: readonly string[], now: number): number {
    for (const [file, changed] of this.#slowed) {
      if (now - changed > untilNormal) {
        this.#slowed.delete(file);
      } else if (files.includes(file)) {
        this.#slowed.set(file, now);
      }
    }
    return files.every((file) => this.#slowed.has(file)) ? slowedQuiet : usualQuiet;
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
