// Knows whether the app was asked to stop, and how long that may still take (RFC 11 rules 18, 19 and 23).

export class StopClock {
  readonly #asked = Promise.withResolvers<void>();
  readonly #over = Promise.withResolvers<void>();
  #end = Number.POSITIVE_INFINITY;
  #timer: NodeJS.Timeout | undefined;

  /** Fulfilled when the app is asked to stop. */
  readonly asked: Promise<void> = this.#asked.promise;
  /** Fulfilled when the time for the whole stop is over. */
  readonly over: Promise<void> = this.#over.promise;
  isAsked = false;

  /** Measured, because code that never pauses holds up the timer. */
  get isOver(): boolean {
    return performance.now() >= this.#end;
  }

  /** Asks for a stop. One that is under way never gets more time than it has. */
  ask(limitMs: number): void {
    const end = performance.now() + limitMs;
    if (end < this.#end) {
      clearTimeout(this.#timer);
      this.#end = end;
      this.#timer = setTimeout(() => this.cutOff(), limitMs);
    }
    this.isAsked = true;
    this.#asked.resolve();
  }

  cutOff(): void {
    clearTimeout(this.#timer);
    this.#end = Number.NEGATIVE_INFINITY;
    this.#over.resolve();
  }
}
