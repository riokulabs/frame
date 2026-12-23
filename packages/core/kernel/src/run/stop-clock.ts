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

const hows = ["asked", "failed", "now"] as const;
/** Is called at once for a stop, for an error that nobody caught, and for a second stop (RFC 36 rules 37, 39 and 40). */
export type StopServer = (how: (typeof hows)[number]) => Promise<void>;

/** The server finishes before the plugins are stopped, within a time of its own. So something is left for them. */
export class ServerStop {
  readonly #clock = new StopClock();
  readonly #stopServer: StopServer | undefined;
  readonly #failed: (error: unknown) => void;
  #told = -1;
  #open = 0;
  #hasFailed = false;

  /** `failed` gets the first error only, and none that comes after a second stop. */
  constructor(stopServer: StopServer | undefined, failed: (error: unknown) => void) {
    this.#stopServer = stopServer;
    this.#failed = failed;
  }

  /** Fulfilled when the server has finished, or its time is over. */
  get over(): Promise<void> {
    return this.#stopServer === undefined ? Promise.resolve() : this.#clock.over;
  }

  /** It should have finished, has not, and `failed` does not know of it. Who breaks it off does not wait for it. */
  get isLate(): boolean {
    return this.#open > 0 && !this.#hasFailed && !this.#isBrokenOff;
  }

  get #isBrokenOff(): boolean {
    return this.#told === hows.indexOf("now");
  }

  /** Tells the server what it does not know yet: never the same twice, and nothing milder than before. */
  tell(how: (typeof hows)[number], limitMs: number): void {
    if (this.#stopServer !== undefined && hows.indexOf(how) > this.#told) {
      this.#told = hows.indexOf(how);
      this.#clock.ask(limitMs);
      this.#call(this.#stopServer, how);
    }
  }

  async #call(stopServer: StopServer, how: (typeof hows)[number]): Promise<void> {
    this.#open += 1;
    try {
      await stopServer(how);
    } catch (error) {
      if (!this.#hasFailed && !this.#isBrokenOff) {
        this.#hasFailed = true;
        this.#failed(error);
      }
    }
    this.#open -= 1;
    if (this.#open === 0) {
      this.#clock.cutOff();
    }
  }
}
