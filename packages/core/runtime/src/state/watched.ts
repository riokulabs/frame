// One part of the state: it is looked at with a limit of time, and it knows since when it is as it is.
import type { StatePart } from "@unpublished/contracts";

export type Found<Part extends StatePart> = Omit<Part, "since">;
/** Aborted, a look has to leave nothing behind. */
export type Look<Part extends StatePart> = (signal: AbortSignal) => Found<Part> | Promise<Found<Part>>;

export interface WatchOptions {
  /** Whoever has no answer after so many milliseconds is unknown. */
  readonly answerMs: number;
  /** In milliseconds since 1970. */
  readonly now: () => number;
}

/** In milliseconds. A look takes far less, unless the database hangs. */
const lastMomentMs = 500;

export class WatchedPart<Part extends StatePart> {
  readonly #look: Look<Part>;
  /** What is said when nobody can find out. */
  readonly #unknown: Found<Part>;
  readonly #options: WatchOptions;
  readonly #stop = new AbortController();
  #isStopped = false;
  /** A look that has no answer yet. No other one begins beside it, or a slow database would get more and more of them. */
  #going: Promise<unknown> | undefined;
  #before: { readonly as: string; readonly since: string | undefined } | undefined;

  constructor(look: Look<Part>, unknown: Found<Part>, options: WatchOptions) {
    this.#look = look;
    this.#unknown = unknown;
    this.#options = options;
  }

  async ask(): Promise<Part> {
    const mayLook = this.#going === undefined && !this.#isStopped;
    const found = mayLook ? await this.#lookNow() : this.#unknown;
    // Another cause is another problem.
    const as = `${found.status} ${"code" in found ? found.code : ""}`;
    if (this.#before?.as !== as) {
      const since = this.#before === undefined ? undefined : new Date(this.#options.now()).toISOString();
      this.#before = { as, since };
    }
    const { since } = this.#before;
    return (since === undefined || found.status === "unknown" ? found : { ...found, since }) as Part;
  }

  async #lookNow(): Promise<Found<Part>> {
    const late = Promise.withResolvers<Found<Part>>();
    const limit = new AbortController();
    const timer = setTimeout(() => {
      limit.abort();
      late.resolve(this.#unknown);
    }, this.#options.answerMs);
    const looking = (async () => this.#look(AbortSignal.any([limit.signal, this.#stop.signal])))()
      .catch(() => this.#unknown)
      .finally(() => {
        this.#going = undefined;
      });
    this.#going = looking;
    try {
      return await Promise.race([looking, late.promise]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * No other look begins. One that is going on has a moment to end by itself, so that no connection is cut for nothing. Then it is
   * broken off. Waits until nothing is left of it.
   */
  async stop(): Promise<void> {
    this.#isStopped = true;
    const timer = setTimeout(() => this.#stop.abort(), lastMomentMs);
    await this.#going;
    clearTimeout(timer);
  }
}
