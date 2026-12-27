// Runs all jobs that are due, one after another, and says what went wrong. For a test of an app, in which no job runs by itself.
import type { JobStore, TakenJob } from "@unpublished/database";
import { endBeforeCode, endWith, nextTryAfter, type TryEnd } from "./try-end.ts";
import type { WorkerOptions } from "./worker.ts";

/** A job that did not come to its end, as it stands when nothing is due any more. */
export interface UnfinishedJob {
  readonly job: string;
  readonly id: string;
  readonly workspace: string;
  /** `waiting`: it is tried again later. */
  readonly state: "failed" | "waiting";
  readonly tries: number;
  readonly code: string;
  /** What was thrown, as it is. Absent if this app has no such job. */
  readonly error?: unknown;
}
interface DueOptions extends Pick<WorkerOptions, "jobs" | "run"> {
  readonly store: JobStore;
  /** How long the code of one job may take. */
  readonly limitMs: number;
}

/** A test has only one release, so nobody else could know the name of a job that this one does not have. */
const unknownAfterMs = 60_000;
const mostJobs = 1_000;
const mostInOneStep = 500;
/** Before every other ID, so the companies come in the order of theirs. */
const beforeAll = "00000000-0000-0000-0000-000000000000";

export async function runDueJobs(options: DueOptions): Promise<readonly UnfinishedJob[]> {
  const { store } = options;
  const unfinished = new Map<string, UnfinishedJob>();
  for (let count = 0; ; count += 1) {
    const job = await nextJob(store);
    if (job === undefined) {
      return [...unfinished.values()];
    }
    if (count === mostJobs) {
      await store.putBack(job, 0);
      throw new Error(
        `${mostJobs} jobs have run, and there are still more. The next one is ${job.name}. Look whether a job enqueues itself again.`,
      );
    }
    unfinished.delete(job.id);
    const left = await tryOnce(options, job);
    if (left !== undefined) {
      unfinished.set(job.id, { job: job.name, id: job.id, workspace: job.workspaceId, ...left });
    }
  }
}

async function nextJob(store: JobStore): Promise<TakenJob | undefined> {
  while ((await store.wakeDue()) === mostInOneStep) {
    // There may be more.
  }
  for (;;) {
    const workspaceId = await store.nextWorkspace(beforeAll);
    if (workspaceId === undefined) {
      return undefined;
    }
    // None if its row is written in a way that this release does not know. Then it does not wait any more either.
    const [job] = await store.take(workspaceId, 1);
    if (job !== undefined) {
      return job;
    }
  }
}

type Left = Pick<UnfinishedJob, "state" | "tries" | "code" | "error">;

/** Gives nothing if the job came to its end. */
async function tryOnce(options: DueOptions, job: TakenJob): Promise<Left | undefined> {
  const { store, jobs } = options;
  const known = jobs.get(job.name);
  if (known === undefined) {
    await store.putBack(job, unknownAfterMs);
    return { state: "waiting", tries: job.try - 1, code: "job.unknown" };
  }
  const { end, error } = await saved(store, job, await endOf(options, job));
  if (end.how === "done") {
    return undefined;
  }
  if (end.how === "back") {
    await store.putBack(job, end.afterMs);
    return { state: "waiting", tries: job.try - 1, code: end.code ?? "job.failed", error };
  }
  // Always the whole pause, and not one by chance: two runs of a test have to do the same.
  const afterMs = end.how === "again" ? nextTryAfter(job, known.until, 1) : undefined;
  const { code } = end;
  if (afterMs === undefined) {
    await store.fail(job, code, end.how === "failed" ? end.reason : undefined);
    return { state: "failed", tries: job.try, code, error };
  }
  await store.again(job, code, afterMs);
  return { state: "waiting", tries: job.try, code, error };
}

type Ended = { readonly end: TryEnd; readonly error?: unknown };

/** What a job started can only be refused at its end. */
async function saved(store: JobStore, job: TakenJob, ended: Ended): Promise<Ended> {
  const { end } = ended;
  if (end.how !== "done") {
    return ended;
  }
  try {
    await (end.save ?? (() => store.done(job)))();
    return ended;
  } catch (error) {
    return { end: endWith(error), error };
  }
}

/** Rejects if its code does not end in time. The job stays with this process, so it is not tried again. */
async function endOf({ run, limitMs }: DueOptions, job: TakenJob): Promise<Ended> {
  const stop = new AbortController();
  const { promise: late, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    const message = `The job ${job.name} did not end within ${limitMs / 1_000} seconds. Look for something in it that nobody ends, such as a promise.`;
    reject(new Error(message));
    stop.abort();
  }, limitMs);
  let hasBegun = false;
  const ran = run(job, stop.signal, () => {
    hasBegun = true;
  }).then(
    (save): Ended => ({ end: { how: "done", save } }),
    (error: unknown) => ({ end: hasBegun ? endWith(error) : endBeforeCode(error), error }),
  );
  return Promise.race([ran, late]).finally(() => clearTimeout(timer));
}
