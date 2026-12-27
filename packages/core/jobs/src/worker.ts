// Runs the jobs of an app in this process, a few at once, and says in the database how each one ended. If the process dies,
// another one takes its jobs back after 60 seconds.
import { JobLost } from "@unpublished/actions";
import type { JobStore, MadeRuns, TakenJob } from "@unpublished/database";
import { Bell } from "./bell.ts";
import type { KnownJob } from "./catalog.ts";
import { canSaveAgain, endBeforeCode, endWith, nextTryAfter, type SaveEnd, type TryEnd, timeLeft } from "./try-end.ts";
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

/** How one try of a job ended, for the window of a developer. */
export interface EndedTry {
  readonly id: string;
  /** Another one each time that the job is taken, also if it was put back before. */
  readonly token: string;
  readonly name: string;
  /** The number of the request that promised the job. */
  readonly request: string;
  /** `again`: it did not succeed, and another try follows. `failed`: none does. */
  readonly result: "done" | "again" | "failed";
  readonly milliseconds: number;
}

/** What a worker does for the work at fixed times of its app. Each function asks the database. */
export interface ScheduleWork {
  /** Whether this release has any. */
  readonly hasAny: boolean;
  /**
   * Takes over if this release is the newest that is left. An app without any work at fixed times does this too, or that of the
   * release before would go on.
   */
  decide(signal: AbortSignal): Promise<void>;
  /** Makes a run of what is due now. */
  makeRuns(): Promise<MadeRuns>;
  /** The rows that are over are gone now, at most 1,000. Call it again until it gives fewer. */
  removeOld(): Promise<number>;
}

export interface WorkerOptions {
  readonly store: JobStore;
  /** How many jobs run at once. With 0, this process runs none. */
  readonly places: number;
  readonly jobs: ReadonlyMap<string, Pick<KnownJob, "until">>;
  /** Absent: nobody makes the runs of work at fixed times here. */
  readonly schedules?: ScheduleWork;
  /**
   * Runs a job. It asks the database once for whom, and calls `begins` right before the code of the job: only from then on is it
   * a try. `signal` is aborted when nobody waits for it any more. It gives what has to be saved together with the end of the job,
   * if there is something.
   */
  readonly run: (job: TakenJob, signal: AbortSignal, begins: () => void) => Promise<SaveEnd | undefined>;
  readonly onFailedTry: (failed: FailedTry) => void;
  /** Called once for each try of this process, and not for what was no try. */
  readonly onEndedTry?: (ended: EndedTry) => void;
  /** This release has no such job. Called once for each name. */
  readonly onUnknown: (name: string) => void;
  /** So many jobs of this name still ran when the time of a stop was over. */
  readonly onBrokenOff: (name: string, count: number) => void;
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
/** For jobs that wait for a release that knows their name, and for saying which names this one knows. */
const [wakeEveryMs, noteEveryMs] = [15_000, 600_000];
/**
 * After a job was woken, this process looks for parked ones each second until so many rounds in a row found none: an older
 * server beside it can take the job first, up to a second later, and parks it again.
 */
const [wakeAgainMs, quietRounds] = [1_000, 5];
/** For failed jobs whose time is over. */
const [removeEveryMs, mostRemoved] = [60_000, 1_000];
const [writeEveryMs, mostWrites] = [1_000, 60]; // After that another process has the job.
const mostInOneStep = 500;
/** As often as a process gives its sign of life. */
const decideEveryMs = 15_000;

/** `failed`: after an error that nobody caught. `now`: what a second stop asks for. */
export type StopHow = "asked" | "failed" | "now";
/** In milliseconds, the same as for requests: until what still runs is broken off. */
const stopTimes = { asked: 30_000, failed: 3_000 } as const;

interface Running {
  readonly job: TakenJob;
  /** Ends the try, whatever its code still does. `false`: it had ended already. */
  readonly end: (end: EndOfRun) => boolean;
}
/** Says how the try ended. */
type Tell = (result: EndedTry["result"]) => void;
/**
 * `left`: its row stays as it is, because another process has it. `lost`: an error that nobody caught ends the process, and this
 * job may have caused it.
 */
type EndOfRun = TryEnd | "left" | { readonly how: "lost" };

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
  #hasFailed = false;
  /** Until a stop breaks off what still runs. */
  #hasTime = true;
  readonly #isOver = Promise.withResolvers<void>();
  #isInTrouble = false;
  /** So many rounds for parked jobs still come after a second. */
  #shortRounds = 0;
  readonly #stopped = new AbortController();

  constructor(options: WorkerOptions) {
    this.#options = options;
    this.#turns = new Turns(options.store);
  }

  start(): void {
    const { places, jobs, schedules } = this.#options;
    if (places === 0 || this.#isStopping) {
      return;
    }
    if (schedules !== undefined) {
      this.#follow(this.#every(decideEveryMs, () => schedules.decide(this.#stopped.signal)));
      if (schedules.hasAny) {
        this.#follow(this.#every(dueEveryMs, () => this.#makeRuns(schedules)));
      }
    }
    this.#follow(this.#every(removeEveryMs, () => this.#removeOld())); // Also what a release before has left.
    // Without a job there is nothing to run, so such an app does not ask for any.
    if (jobs.size > 0) {
      this.#follow(this.#takeTurns());
      this.#follow(this.#every(dueEveryMs, () => this.#lookAtTimes()));
      this.#follow(
        this.#every(
          () => (this.#shortRounds > 0 ? wakeAgainMs : wakeEveryMs),
          () => this.#wakeParked(),
        ),
      );
      this.#follow(this.#every(noteEveryMs, () => this.#noteNames()));
      // Also during a stop: otherwise another process could take what still comes to its end here.
      this.#follow(
        this.#every(
          keepEveryMs,
          () => this.#keep(),
          () => this.#running.size > 0,
        ),
      );
    }
  }

  async #makeRuns(schedules: ScheduleWork): Promise<void> {
    for (let isMore = true; isMore && !this.#isStopping; ) {
      const found = await schedules.makeRuns();
      isMore = found.isMore;
      if (found.made > 0) {
        this.look();
      }
    }
  }

  /** This process has just saved a job that is due at once. */
  look(): void {
    this.#placeOrJob.ring();
  }

  /**
   * Takes no more, and lets those that run come to their end within the time of `how`. Then they are broken off. Each further
   * call can only make it faster. Fulfilled when nothing runs and every end is written.
   */
  async stop(how: StopHow = "asked"): Promise<void> {
    this.#isStopping = true;
    this.#stopped.abort();
    this.#hasFailed ||= how === "failed";
    this.#placeOrJob.ring();
    for (const bell of this.#others) {
      bell.ring();
    }
    if (how === "now") {
      this.#breakOff();
    }
    const timer = how === "now" ? undefined : setTimeout(() => this.#breakOff(), stopTimes[how]);
    while (this.#work.size > 0) {
      await Promise.all(this.#work);
    }
    clearTimeout(timer);
  }

  /** They lose no try by it. After an error that nobody caught, one of them may be the cause, so for each this is counted. */
  #breakOff(): void {
    this.#hasTime = false;
    const names = [...this.#running].flatMap(({ job, end }) =>
      end(this.#hasFailed ? { how: "lost" } : { how: "back", afterMs: 0 }) ? [job.name] : [],
    );
    for (const [name, all] of Map.groupBy(names, (one) => one)) {
      this.#options.onBrokenOff(name, all.length);
    }
    this.#isOver.resolve();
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

  /** Until the stop, or as long as `goesOn` says so after that. */
  async #every(pause: number | (() => number), work: () => Promise<void>, goesOn = () => false): Promise<void> {
    const bell = new Bell();
    this.#others.push(bell);
    while (!this.#isStopping || goesOn()) {
      const isDone = await this.#asked(async () => {
        await work();
        return true;
      });
      if (!this.#isStopping || goesOn()) {
        const pauseMs = typeof pause === "number" ? pause : pause();
        await bell.wait(isDone ? pauseMs : Math.min(pauseMs, idleEveryMs));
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

  async #wakeParked(): Promise<void> {
    const names = [...this.#options.jobs.keys()];
    this.#shortRounds = Math.max(0, this.#shortRounds - 1);
    for (let isMore = true; isMore && !this.#isStopping; ) {
      const { woken, passedOver } = await this.#options.store.wakeParked(names);
      if (woken > 0 || passedOver) {
        this.#shortRounds = quietRounds;
      }
      if (woken > 0) {
        this.look(); // At once: an older server beside this one could take them first, and would park them again.
      }
      isMore = woken === mostInOneStep;
    }
  }

  /** The names come first: after a time in which the whole app was off, nobody else has said that somebody knows them. */
  async #noteNames(): Promise<void> {
    const { store, jobs, onFailedTry } = this.#options;
    await store.noteNames([...jobs.keys()]);
    for (let isMore = true; isMore && !this.#isStopping; ) {
      const over = await store.failParked();
      for (const { name, id, try: count } of over) {
        onFailedTry({ name, id, try: count, code: "job.handler_missing", isLast: true });
      }
      isMore = over.length === mostInOneStep;
    }
  }

  async #removeOld(): Promise<void> {
    const { store, schedules } = this.#options;
    const ofSchedules = schedules === undefined ? [] : [() => schedules.removeOld()];
    for (const remove of [() => store.removeFailed(), () => store.removeCounts(), ...ofSchedules]) {
      while (!this.#isStopping && (await remove()) >= mostRemoved) {
        // There may be more.
      }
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
      await this.#inPlace({ job, end: () => false }, async () => {
        await this.#write(job, { how: "parked" });
      });
      return;
    }
    const { promise: ended, resolve } = Promise.withResolvers<EndOfRun>();
    let hasEnded = false;
    const end: Running["end"] = (how) => {
      const isFirst = !hasEnded;
      hasEnded = true;
      resolve(how);
      return isFirst;
    };
    await this.#inPlace({ job, end }, () => this.#try(job, known.until, ended, end));
  }

  /** Whoever has a place is kept from other processes, and frees the place at its end. */
  async #inPlace(running: Running, work: () => Promise<void>): Promise<void> {
    this.#running.add(running);
    await work();
    this.#running.delete(running);
    this.#placeOrJob.ring();
    if (this.#isStopping && this.#running.size === 0) {
      for (const bell of this.#others) {
        bell.ring();
      }
    }
  }

  async #try(job: TakenJob, until: KnownJob["until"], ended: Promise<EndOfRun>, end: Running["end"]): Promise<void> {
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
    const tookMs = now() - began;
    const tell = (result: EndedTry["result"]) => {
      const { id, token, name, request } = job;
      this.#options.onEndedTry?.({ id, token, name, request, result, milliseconds: Math.round(tookMs) });
    };
    if (how !== "left" && how.how === "lost") {
      await this.#lose(job, tell);
    } else if (how !== "left") {
      const end = how.how === "done" && how.save !== undefined ? await this.#save(how.save, tell) : how;
      if (end !== undefined) {
        await this.#finish({ ...job, sinceDueMs: job.sinceDueMs + tookMs }, end, until, tell);
      }
    }
  }

  async #run(job: TakenJob, signal: AbortSignal): Promise<TryEnd | "left"> {
    let hasBegun = false;
    try {
      const save = await this.#options.run(job, signal, () => {
        hasBegun = true;
      });
      return { how: "done", save };
    } catch (error) {
      if (error instanceof JobLost) {
        return "left";
      }
      return hasBegun ? endWith(error) : endBeforeCode(error);
    }
  }

  #sayUnknown(name: string): void {
    if (!this.#unknown.has(name)) {
      this.#unknown.add(name);
      this.#options.onUnknown(name);
    }
  }

  async #finish(job: TakenJob, end: TryEnd, until: KnownJob["until"], tell: Tell): Promise<void> {
    // One whose code has never begun gets its one try, however long it was parked or had no connection: that is not its fault.
    const isBack = end.how === "back" && (end.afterMs === 0 || job.try === 1 || timeLeft(job, until) >= end.afterMs);
    if (end.how === "done" || isBack) {
      if (end.how === "done") {
        tell("done");
      }
      await this.#write(job, end);
      return;
    }
    // Put back, it would come after its time is over.
    const { code = "job.failed", error = undefined } = end.how === "back" ? { code: end.code } : end;
    const reason = end.how === "failed" ? end.reason : undefined;
    const random = this.#options.random ?? Math.random;
    const afterMs = end.how === "again" ? nextTryAfter(job, until, random()) : undefined;
    const { name, id, try: count } = job;
    const isLast = afterMs === undefined;
    if (await this.#writeFailure(job, isLast ? { how: "failed", code, reason } : { how: "again", code, afterMs })) {
      this.#options.onFailedTry({ name, id, try: count, code, isLast, error });
      tell(isLast ? "failed" : "again");
    }
  }

  /**
   * Whether this try failed as far as anybody can know, so that it is told once. If the job is not ours any more, either our own
   * write came through and only its answer got lost, or the change of the job was saved, or another process has the job.
   * Only the first is a failure: whoever read of one in the second case could do the work once more by hand.
   */
  async #writeFailure(job: TakenJob, end: Written): Promise<boolean> {
    let writes = 0;
    const isOurs = await this.#insist(() => {
      writes += 1;
      return this.#send(job, end);
    });
    if (isOurs !== false) {
      return true;
    }
    return writes > 1 && (await this.#insist(() => this.#options.store.isFailed(job))) !== false;
  }

  /** Gives how the try ended if its end can never be saved like this. */
  async #save(save: SaveEnd, tell: Tell): Promise<TryEnd | undefined> {
    const saved = await this.#insist(() =>
      save().then(
        (isOurs) => ({ isOurs }),
        (error: unknown) => {
          if (canSaveAgain(error)) {
            throw error;
          }
          return { failed: endWith(error) };
        },
      ),
    );
    if (saved !== undefined && "failed" in saved) {
      return saved.failed;
    }
    // If it is not ours any more, an earlier question was saved and only its answer got lost, or another process has the job.
    if (saved?.isOurs) {
      tell("done");
    }
    return undefined;
  }

  async #lose(job: TakenJob, tell: Tell): Promise<void> {
    const state = await this.#insist(() => this.#options.store.lose(job));
    if (state !== undefined) {
      const { name, id, try: count } = job;
      this.#options.onFailedTry({ name, id, try: count, code: "job.worker_lost", isLast: state === "failed" });
      tell(state === "failed" ? "failed" : "again");
    }
  }

  /** `false`: the job was not ours any more. Nothing if the database did not answer. */
  async #write(job: TakenJob, end: Written): Promise<boolean | undefined> {
    return this.#insist(() => this.#send(job, end));
  }

  /**
   * Asks again while the database is away: the job is still ours for up to 60 seconds. During a stop too, as long as that has
   * time, because a job whose end is not written would run once more.
   */
  async #insist<T>(ask: () => Promise<T>): Promise<T | undefined> {
    for (let writes = 1; ; writes += 1) {
      const found = await this.#asked(async () => ({ answer: await ask() }));
      if (found !== undefined || !this.#hasTime || writes === mostWrites) {
        return found?.answer;
      }
      const pause = Promise.withResolvers<void>();
      const timer = setTimeout(pause.resolve, writeEveryMs);
      await Promise.race([pause.promise, this.#isOver.promise]);
      clearTimeout(timer);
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
      case "parked":
        return store.park(job);
      case "failed":
        return store.fail(job, end.code, end.reason);
      case "again":
        return store.again(job, end.code, end.afterMs);
    }
  }
}

type Written =
  | Extract<TryEnd, { readonly how: "done" | "back" }>
  | { readonly how: "parked" }
  | { readonly how: "failed"; readonly code: string; readonly reason: string | undefined }
  | { readonly how: "again"; readonly code: string; readonly afterMs: number };
