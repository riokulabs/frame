// One page that listens: what it gets, when it is asked for whether it still may, and when its stream ends (RFC 68 rules 13,
// 25 to 37, 40 and 41).
import type { Found, HeardChange } from "@unpublished/data";
import type { SavedChange } from "@unpublished/database";
import { beginning, changed, gone, readAgain, signOfLife } from "./messages.ts";
import { Remembered } from "./remembered.ts";
import type { Heard, StopListening } from "./watcher.ts";

/**
 * `unknown`: nobody can say it now, such as while the database is away. That is no "no". `slow`: its own question took too
 * long.
 */
export type MayHear =
  | ({ readonly says: "yes" } & Found)
  | { readonly says: "no" }
  | { readonly says: "unknown" }
  | { readonly says: "slow" };

export interface ListenerOptions {
  readonly watch: (heard: Heard) => Promise<StopListening>;
  /**
   * Looks at the listener, and then asks which of these they may hear of, and which of `known` they can still find. Both with what
   * counts at this moment.
   */
  readonly ask: (changes: readonly SavedChange[], known: readonly string[] | "all") => Promise<MayHear>;
  /** At the next look for all listeners of the company. */
  readonly inLine: (work: () => Promise<void>) => Promise<void>;
  /** From 0 to 1. */
  readonly random: () => number;
  readonly failed: (error: unknown) => unknown;
  /** The server takes nothing new any more. */
  readonly isOver: () => boolean;
  /** Hears of a page that begins, and how to end it. What it gives is called when the page is gone. */
  readonly began: (end: () => void) => () => void;
}

const lifeMs = 15_000;
const lookMs = 60_000;
/** Then everything about the route is tested anew, because the browser comes back. */
const [shortestMs, longestMs] = [600_000, 900_000];
const takingMs = 60_000;
/** More at once are one `ready`, at most so often. */
const mostAtOnce = 100;
const readyMs = 10_000;
const againMs = 1000;

/** Mostly the list that all listeners of a company got. By it, those who ask the same are found quickly. */
const joined = (one: readonly SavedChange[], other: readonly SavedChange[]): readonly SavedChange[] =>
  one.length === 0 ? other : other.length === 0 ? one : [...one, ...other];

class Listener {
  readonly #options: ListenerOptions;
  readonly #controller: ReadableStreamDefaultController<Uint8Array>;
  readonly #timers = new Set<NodeJS.Timeout>();
  #stop: StopListening | undefined;
  #forget: (() => void) | undefined;
  #isOver = false;
  /** The first `ready` was sent. */
  #hasBegun = false;
  /** The browser has taken everything, and waits for more. */
  #isTaken = true;
  #late: NodeJS.Timeout | undefined;
  /** What nobody has asked for yet, or what nobody could say. */
  #kept: readonly SavedChange[] = [];
  /** So much was saved that nobody knows what. */
  #hasMissed = false;
  #isAsking = false;
  /** What is kept waits for a timer. */
  #isResting = false;
  /** The last `ready` was not long ago. */
  #hasJustRead = false;
  /** Its question is too slow. It is not asked again, so that the others of the company need not wait for it. */
  #isBehind = false;
  /** Absent: the list is too long, or nobody could read it. Then the page is told of no record that is gone. */
  #remembered: Remembered | undefined;
  /** So many looks at the fixed times in a row could not be done. */
  #unknown = 0;

  constructor(options: ListenerOptions, controller: ReadableStreamDefaultController<Uint8Array>) {
    this.#options = options;
    this.#controller = controller;
  }

  async begin(): Promise<void> {
    const { watch, random, began } = this.#options;
    if (this.#options.isOver()) {
      this.#send(beginning(random)); // It says when the browser comes back, to another server.
      this.end();
      return;
    }
    this.#forget = began(() => this.end());
    this.#every(lifeMs, () => this.#isTaken && this.#send(signOfLife));
    this.#every(lookMs, () => this.#lookAgain());
    this.#after(shortestMs + random() * (longestMs - shortestMs), () => this.end());
    try {
      const stop = await watch((changes) => {
        if (changes === "missed") {
          this.#hasMissed = true;
        } else {
          this.#kept = joined(this.#kept, changes);
        }
        this.#askForKept();
      });
      this.#stop = stop;
    } catch {
      this.end(); // Whoever watches has said why. The browser comes back.
      return;
    }
    if (this.#isOver) {
      this.#stop();
      return;
    }
    await this.#options.inLine(() => this.#remember());
    if (!this.#isOver) {
      this.#hasBegun = true;
      this.#sendReady(beginning(random));
    }
  }

  /** Whatever is saved from here on is found by the next question, because the stream is watched already. */
  async #remember(): Promise<void> {
    const answer = this.#isOver ? undefined : await this.#mayHear([], "all");
    this.#rememberOnly(answer?.says === "yes" ? answer.found : undefined);
  }

  #rememberOnly(ids: readonly string[] | undefined): void {
    this.#remembered = ids && new Remembered(ids);
  }

  /** The browser takes the next piece. */
  taken(): void {
    this.#isTaken = true;
    clearTimeout(this.#late);
    this.#askForKept();
  }

  end(): void {
    if (this.leave()) {
      this.#controller.close();
    }
  }

  /** Whether it was still there. Nothing more is asked or sent after it. */
  leave(): boolean {
    if (this.#isOver) {
      return false;
    }
    this.#isOver = true;
    this.#kept = [];
    clearTimeout(this.#late);
    this.#timers.forEach(clearTimeout);
    this.#stop?.();
    this.#forget?.();
    return true;
  }

  #send(text: string): void {
    this.#controller.enqueue(Buffer.from(text));
    // Of several that wait, the first one counts. Otherwise each sign of life would give a browser that is stuck more time.
    if (this.#isTaken) {
      this.#isTaken = false;
      this.#late = setTimeout(() => this.end(), takingMs).unref();
    }
  }

  #askForKept(): void {
    const hasNews = this.#hasMissed || this.#kept.length > 0;
    if (
      hasNews &&
      this.#hasBegun &&
      !this.#isBehind &&
      !this.#isAsking &&
      !this.#isResting &&
      this.#isTaken &&
      !this.#isOver
    ) {
      this.#isAsking = true;
      void this.#options
        .inLine(() => this.#askNow())
        .finally(() => {
          this.#isAsking = false;
          this.#askForKept();
        });
    }
  }

  async #askNow(): Promise<void> {
    if (this.#isOver || !this.#isTaken) {
      return;
    }
    // Whatever came until its turn: one message stands for several changes of a record.
    const [changes, hasMissed] = [this.#kept, this.#hasMissed];
    [this.#kept, this.#hasMissed] = [[], false];
    // The page reads everything again then, so what it has is read anew here too. Nobody knows what was missed.
    const answer = await this.#mayHear(changes, hasMissed ? "all" : []);
    if (this.#isOver || answer === undefined) {
      return;
    }
    if (answer.says === "unknown") {
      this.#keep(changes, hasMissed);
      this.#after(againMs, () => this.#goOn());
    } else if (answer.says === "yes") {
      // One that it cannot find any more is not told now: whoever lost it before would learn when somebody changes it.
      if (hasMissed) {
        this.#rememberOnly(answer.found);
      } else {
        this.#remembered?.add(answer.found ?? []);
      }
      this.#tell(answer.heard, changes, hasMissed);
    }
    this.#isBehind = answer.says === "slow";
    // After a "no", nothing is sent for these changes, also if the right is back later. Whether the stream ends is decided at
    // its fixed times, so the end does not tell that something was saved.
  }

  #tell(heard: readonly HeardChange[], changes: readonly SavedChange[], hasMissed: boolean): void {
    if (hasMissed || heard.length > mostAtOnce) {
      if (this.#hasJustRead) {
        this.#keep(changes, hasMissed);
      } else {
        this.#sendReady();
      }
    } else if (heard.length > 0) {
      this.#send(heard.map(changed).join(""));
    }
  }

  #sendReady(before = ""): void {
    this.#send(before + readAgain(this.#remembered !== undefined));
    this.#hasJustRead = true;
    this.#after(readyMs, () => {
      this.#hasJustRead = false;
      this.#goOn();
    });
  }

  #keep(changes: readonly SavedChange[], hasMissed: boolean): void {
    this.#kept = joined(changes, this.#kept);
    this.#hasMissed ||= hasMissed;
    this.#isResting = true;
  }
  #goOn(): void {
    this.#isResting = false;
    this.#askForKept();
  }

  #lookAgain(): void {
    if (this.#isBehind) {
      this.end(); // The browser comes back, and reads all.
      return;
    }
    void this.#options.inLine(async () => {
      if (this.#isOver) {
        return;
      }
      const known = this.#remembered?.all ?? [];
      const answer = await this.#mayHear([], known);
      this.#unknown = answer?.says === "unknown" ? this.#unknown + 1 : 0;
      // If even this is too slow, or its list has grown too long, the browser comes back and hears that none is told.
      if (answer?.says === "no" || answer?.says === "slow" || this.#unknown > 1) {
        this.end();
      } else if (answer?.says === "yes") {
        // Only what was asked about can be gone. A change that was answered meanwhile can have brought another one.
        const there = new Set(answer.found);
        const lost = known.filter((id) => !there.has(id));
        this.#remembered?.forget(lost);
        this.#tellGone(lost);
        if (this.#remembered?.isFull) {
          this.end();
        }
      }
    });
  }

  #tellGone(ids: readonly string[]): void {
    if (this.#isOver || ids.length === 0) {
      return;
    }
    if (ids.length <= mostAtOnce) {
      this.#send(ids.map(gone).join(""));
    } else if (this.#hasJustRead) {
      this.#keep([], true);
    } else {
      this.#sendReady();
    }
  }

  /** Nothing: a fault of the server. Then the stream is over. */
  async #mayHear(changes: readonly SavedChange[], known: readonly string[] | "all" = []): Promise<MayHear | undefined> {
    try {
      return await this.#options.ask(changes, known);
    } catch (error) {
      if (!this.#isOver) {
        this.#options.failed(error);
        this.end();
      }
      return undefined;
    }
  }

  #every(ms: number, work: () => void): void {
    this.#timers.add(setInterval(work, ms).unref());
  }
  #after(ms: number, work: () => void): void {
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      work();
    }, ms).unref();
    this.#timers.add(timer);
  }
}

/** Nobody listens before the first piece is asked for, so an answer that nobody reads costs nothing. */
export function streamFor(options: ListenerOptions): ReadableStream<Uint8Array> {
  let listener: Listener | undefined;
  return new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (listener === undefined) {
          listener = new Listener(options, controller);
          void listener.begin();
        } else {
          listener.taken();
        }
      },
      cancel() {
        listener?.leave();
      },
    },
    { highWaterMark: 0 },
  );
}
