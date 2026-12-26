// Runs the jobs of an app in this process, a few at once, and says in the database how each one ended. If the process dies,
// another one takes its jobs back after 60 seconds.
import type { JobStore, TakenJob } from "@unpublished/database";
import { Bell } from "./bell.ts";
import type { KnownJob } from "./catalog.ts";
import { endBeforeCode, endWith, nextTryAfter, type TryEnd, timeLeft } from "./try-end.ts";
import { Turns } from "./turns.ts";

/** One try that did not succeed, for the log. */
export interface FailedTry {
  readonly name: string;
  readonly id: string;
  /** Counts from 1. */
  readonly try: number;
  readonly code: string;
  /** Nobody tries it again. */
  readonly isLast: boolean;
  /** What its code threw. It can hold anything, so the log decides what of it may be shown. */
  readonly error?: unknown;
}

export interface WorkerOptions {
  readonly store: JobStore;
  /** How many jobs run at once. With 0, this process runs none. */
  readonly places: number;
  readonly jobs: ReadonlyMap<string, Pick<KnownJob, "until">>;
  /**
   * Runs a job. It asks the database once for whom, and calls `begins` right before the code of the job: only from then on is it
   * a try. `signal` is aborted when nobody waits for it any more.
   */
  readonly run: (job: TakenJob, signal: AbortSignal, begins: () => void) => Promise<void>;
  readonly onFailedTry: (failed: FailedTry) => void;
  /** This release has no such job. Called once for each name. */
  readonly onUnknown: (name: string) => void;
  /** The database did not answer. Called once, until it answers again. */
  readonly onTrouble: (error: unknown) => void;
  /** From 0 up to 1. */
  readonly random?: () => number;
  /** In milliseconds, by a counter that nobody can set. */
  readonly now?: () => number;
}

const [lookEveryMs, idleEveryMs, looksUntilIdle] = [200, 1_000, 300]; // Idle after a minute.
const [dueEveryMs, keepEveryMs] = [1_000, 15_000];
const mostOfOneTryMs = 15 * 60_000;
/** A job that this release does not have waits so long before it is looked at again. */
export const unknownAfterMs = 60_000;
const [writeEveryMs, mostWrites] = [1_000, 60]; // After that another process has the job.
const mostInOneStep = 500;

interface Running {
  readonly job: TakenJob;
  /** Ends the try, whatever its code still does. `left`: its row stays as it is, for example because another process has it. */
  readonly end: (end: TryEnd | "left") => void;
}

export class Worker {
  readonly #options: WorkerOptions;
  readonly #turns: Turns;
  readonly #running = new Set<Running>();
  /** What a stop waits for. */
  readonly #work = new Set<Promise<void>>();
  readonly #placeOrJob = new Bell();
  /** Of the loops that wait for a time alone. */
  readonly #others: Bell[] = [];
  readonly #unknown = new Set<string>();
  #isStopping = false;
  #isInTrouble = false;

  constructor(options: WorkerOptions) {
    this.#options = options;
    this.#turns = new Turns(options.store);
  }

  start(): void {
    if (this.#options.places > 0) {
      this.#follow(this.#takeTurns());
      this.#follow(this.#every(dueEveryMs, () => this.#lookAtTimes()));
      this.#follow(this.#every(keepEveryMs, () => this.#keep()));
    }
  }

  /** This process has just saved a job that is due at once. */
  look(): void {
    this.#placeOrJob.ring();
  }

  /** Somebody asked for a stop. Takes no more, and gives those that run back at once. They lose no try by it. */
  stop(): Promise<void> {
    return this.#stopWith({ how: "back", afterMs: 0 });
  }

  /**
   * The process ends after an error that nobody caught. One of the jobs may have caused it, so they stay as they are: whoever
   * takes them back counts that, and the third time is the last.
   */
  leave(): Promise<void> {
    return this.#stopWith("left");
  }

  async #stopWith(how: TryEnd | "left"): Promise<void> {
    this.#isStopping = true;
    for (const { end } of this.#running) {
      end(how);
    }
    this.#placeOrJob.ring();
    for (const bell of this.#others) {
      bell.ring();
    }
    while (this.#work.size > 0) {
      await Promise.all(this.#work);
    }
  }

  #follow(work: Promise<void>): void {
    this.#work.add(work);
    work.finally(() => this.#work.delete(work));
  }

  async #takeTurns(): Promise<void> {
    // Of these, none could be taken since the last job. After a whole circle it waits.
    const inVain = new Set<string>();
    let looks = 0;
    while (!this.#isStopping) {
      const free = this.#options.places - this.#running.size;
      if (free <= 0) {
        await this.#placeOrJob.wait();
        continue;
      }
      const turn = await this.#asked(() => this.#turns.take(this.#places(free)));
      if (turn !== undefined && turn.jobs.length > 0) {
        inVain.clear();
        looks = 0;
        this.#beginAll(turn.jobs);
      } else if (turn !== undefined && !inVain.has(turn.workspaceId)) {
        inVain.add(turn.workspaceId);
      } else {
        inVain.clear();
        looks += 1;
        await this.#placeOrJob.wait(this.#pauseAfter(looks));
      }
    }
  }

  #pauseAfter(looks: number): number {
    return looks > looksUntilIdle || this.#isInTrouble ? idleEveryMs : lookEveryMs;
  }

  #beginAll(jobs: readonly TakenJob[]): void {
    for (const job of jobs) {
      this.#follow(this.#begin(job));
    }
  }

  #places(free: number) {
    const of = (workspaceId: string) => [...this.#running].filter(({ job }) => job.workspaceId === workspaceId).length;
    return { all: this.#options.places, free, of };
  }

  /** Nothing if the database does not answer. The process goes on, and asks again later. */
  async #asked<T>(ask: () => Promise<T>): Promise<T | undefined> {
    try {
      const answer = await ask();
      this.#isInTrouble = false;
      return answer;
    } catch (error) {
      if (!this.#isInTrouble) {
        this.#isInTrouble = true;
        this.#options.onTrouble(error);
      }
      return undefined;
    }
  }

  async #every(pauseMs: number, work: () => Promise<void>): Promise<void> {
    const bell = new Bell();
    this.#others.push(bell);
    while (!this.#isStopping) {
      await this.#asked(work);
      if (!this.#isStopping) {
        await bell.wait(pauseMs);
      }
    }
  }

  async #lookAtTimes(): Promise<void> {
    const { store } = this.#options;
    for (let isMore = true; isMore && !this.#isStopping; ) {
      const due = await store.wakeDue();
      const lost = await store.takeBack();
      for (const { name, id, try: count, state } of lost) {
        this.#options.onFailedTry({ name, id, try: count, code: "job.worker_lost", isLast: state === "failed" });
      }
      if (due + lost.length > 0) {
        this.look();
      }
      isMore = due === mostInOneStep || lost.length === mostInOneStep;
    }
  }

  async #keep(): Promise<void> {
    const running = [...this.#running];
    const lost = await this.#options.store.keep(running.map(({ job }) => job));
    for (const { job, end } of running) {
      if (lost.includes(job)) {
        end("left");
      }
    }
  }

  async #begin(job: TakenJob): Promise<void> {
    const known = this.#options.jobs.get(job.name);
    if (this.#isStopping) {
      await this.#write(job, { how: "back", afterMs: 0 }); // It was on its way when the stop came.
      return;
    }
    if (known === undefined) {
      this.#sayUnknown(job.name);
      // Until that is written it has a place. Otherwise, with very many of them, the next ones would be taken at once.
      await this.#inPlace({ job, end() {} }, () => this.#write(job, { how: "back", afterMs: unknownAfterMs }));
      return;
    }
    const { promise: ended, resolve: end } = Promise.withResolvers<TryEnd | "left">();
    await this.#inPlace({ job, end }, () => this.#try(job, known.until, ended, end));
  }

  /** Whoever has a place is kept from other processes, and frees the place at its end. */
  async #inPlace(running: Running, work: () => Promise<void>): Promise<void> {
    this.#running.add(running);
    await work();
    this.#running.delete(running);
    this.#placeOrJob.ring();
  }

  async #try(
    job: TakenJob,
    until: KnownJob["until"],
    ended: Promise<TryEnd | "left">,
    end: Running["end"],
  ): Promise<void> {
    const now = this.#options.now ?? (() => performance.now());
    const began = now();
    const stop = new AbortController();
    const timer = setTimeout(() => end({ how: "again", code: "job.too_slow" }), mostOfOneTryMs);
    this.#run(job, stop.signal).then(end); // What comes after the end of the try changes nothing any more.
    const how = await ended;
    clearTimeout(timer);
    if (how === "left" || how.how !== "done") {
      stop.abort();
    }
    if (how !== "left") {
      await this.#finish({ ...job, sinceDueMs: job.sinceDueMs + now() - began }, how, until);
    }
  }

  async #run(job: TakenJob, signal: AbortSignal): Promise<TryEnd> {
    let hasBegun = false;
    try {
      await this.#options.run(job, signal, () => {
        hasBegun = true;
      });
      return { how: "done" };
    } catch (error) {
      return hasBegun ? endWith(error) : endBeforeCode(error);
    }
  }

  #sayUnknown(name: string): void {
    if (!this.#unknown.has(name)) {
      this.#unknown.add(name);
      this.#options.onUnknown(name);
    }
  }

  async #finish(job: TakenJob, end: TryEnd, until: KnownJob["until"]): Promise<void> {
    if (end.how === "done" || (end.how === "back" && (end.afterMs === 0 || timeLeft(job, until) >= end.afterMs))) {
      await this.#write(job, end);
      return;
    }
    // Put back, it would come after its time is over.
    const { code = "job.failed", error = undefined } = end.how === "back" ? { code: end.code } : end;
    const random = this.#options.random ?? Math.random;
    const afterMs = end.how === "again" ? nextTryAfter(job, until, random()) : undefined;
    const { name, id, try: count } = job;
    this.#options.onFailedTry({ name, id, try: count, code, isLast: afterMs === undefined, error });
    await this.#write(job, afterMs === undefined ? { how: "failed", code } : { how: "again", code, afterMs });
  }

  /** While the database is away, the job is still ours for up to 60 seconds. */
  async #write(job: TakenJob, end: Written): Promise<void> {
    for (let writes = 1; ; writes += 1) {
      const wasAsked = await this.#asked(async () => {
        await this.#send(job, end);
        return true;
      });
      if (wasAsked || this.#isStopping || writes === mostWrites) {
        return;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, writeEveryMs);
      });
    }
  }

  /** The answer says whether the job was still ours. If not, another process has it, and there is nothing to do. */
  #send(job: TakenJob, end: Written): Promise<boolean> {
    const { store } = this.#options;
    switch (end.how) {
      case "done":
        return store.done(job);
      case "back":
        return store.putBack(job, end.afterMs);
      case "failed":
        return store.fail(job, end.code);
      case "again":
        return store.again(job, end.code, end.afterMs);
    }
  }
}

type Written =
  | Extract<TryEnd, { readonly how: "done" | "back" }>
  | { readonly how: "failed"; readonly code: string }
  | { readonly how: "again"; readonly code: string; readonly afterMs: number };
