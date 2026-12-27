// The door of this folder: what `jobs` gets for the jobs in the database (RFC 43 rules 24, 25, 28 to 32 and 34).
import { type Database, poolOf } from "../connect/connect.ts";
import { type Calls, inTransaction, inWorkspace } from "../transaction/transaction.ts";
import { type TakenBack, takeBack, wakeDue } from "./due.ts";
import { type End, endTry, isFailedTry, keepJobs, loseJob } from "./end.ts";
import { removeCounts, removeFailed } from "./old.ts";
import { failParked, noteNames, type Woken, wakeParked } from "./parked.ts";
import { type Table, tableOf } from "./send.ts";
import { type HeldJob, nextWorkspace, type TakenJob, takeJobs } from "./take.ts";

export type { TakenBack } from "./due.ts";
export { removeSchedules } from "./old.ts";
export { changeRows, type Table, tableOf } from "./send.ts";
export type { HeldJob, TakenJob } from "./take.ts";

/** Each function is a transaction of its own. All times are those of the database, unless a test gave a clock of its own. */
export interface JobStore {
  /**
   * The next workspace that has a waiting job, after this one, and behind the last one the first again. So it can be
   * the same. `undefined`: no job waits. A new process begins behind a random ID.
   */
  nextWorkspace(after: string): Promise<string | undefined>;
  /** Those that are due longest: at most `most`, and never more than 4. They are ours for 60 seconds. */
  take(workspaceId: string, most: number): Promise<readonly TakenJob[]>;
  /** From now on they are ours for 60 seconds again. Gives those that are ours no longer: stop them. */
  keep(jobs: readonly HeldJob[]): Promise<readonly HeldJob[]>;
  /** Its code came to the end, so the row goes. This and the next three give `false` if the job is ours no longer: nothing was written. */
  done(job: HeldJob): Promise<boolean>;
  /** The try failed, and the next one is due after this time. */
  again(job: HeldJob, code: string, afterMs: number): Promise<boolean>;
  /** Due again after this time, and this was no try. */
  putBack(job: HeldJob, afterMs: number): Promise<boolean>;
  /**
   * Its process ends after an error that nobody caught, and this job may have caused it. It is due again at once, or has failed
   * if this was the third time in a row. `undefined`: it is ours no longer.
   */
  lose(job: HeldJob): Promise<TakenBack["state"] | undefined>;
  /** This release does not have its name. It waits for one that does, and this was no try. */
  park(job: HeldJob): Promise<boolean>;
  /** Nobody tries it again. `reason` has 200 characters at most, and nothing that somebody typed. */
  fail(job: HeldJob, code: string, reason?: string): Promise<boolean>;
  /** Whether `again` or `fail` was written for this very try. For whoever did not hear their answer. */
  isFailed(job: HeldJob): Promise<boolean>;
  /** Jobs whose time has come are waiting now, at most 500. Call it again until it gives fewer. */
  wakeDue(): Promise<number>;
  /** Takes back what a process has had for too long, at most 500. Call it again until it gives fewer. */
  takeBack(): Promise<readonly TakenBack[]>;
  /** Parked jobs with one of these names are waiting now, at most 500. Call it again until it wakes fewer. */
  wakeParked(names: readonly string[]): Promise<Woken>;
  /** Says that a process with these names runs. */
  noteNames(names: readonly string[]): Promise<void>;
  /**
   * Parked jobs for which no release came in 24 hours have failed now, at most 500. Call it again until it gives fewer, and
   * only after `noteNames`: if the whole app was off, nobody has said for long what it knows.
   */
  failParked(): Promise<readonly TakenBack[]>;
  /** Jobs that failed 30 days ago are gone now, at most 1,000. Call it again until it gives fewer. */
  removeFailed(): Promise<number>;
  /** The same for the counts of requests whose jobs started no others for 30 days. */
  removeCounts(): Promise<number>;
}

/** `now` is only for the test of an app, whose clock stands still. Several servers would each have another time. */
export function jobStoreOf(database: Database, now?: () => Date): JobStore {
  const pool = poolOf(database);
  const { engine } = database;
  const inAll = <T>(kind: keyof Calls, run: (table: Table) => Promise<T>) =>
    inTransaction(engine, pool, kind, (query, work) => run(tableOf(engine, query, work, now)));
  const inOne = <T>(workspaceId: string, run: (table: Table) => Promise<T>) =>
    inWorkspace(engine, pool, "transaction", workspaceId, (query, work) => run(tableOf(engine, query, work, now)));
  const end = (job: HeldJob, how: End) => inOne(job.workspaceId, (table) => endTry(table, job, how));
  return {
    nextWorkspace: (after) => inAll("read", (table) => nextWorkspace(table, after)),
    async take(workspaceId, most) {
      checkCount(most, 1);
      return inOne(workspaceId, (table) => takeJobs(table, workspaceId, most));
    },
    keep: (jobs) => inAll("transaction", (table) => keepJobs(table, jobs)),
    done: (job) => end(job, { state: "done" }),
    async again(job, code, afterMs) {
      checkCount(afterMs, 0);
      return end(job, { state: "later", code, afterMs });
    },
    async putBack(job, afterMs) {
      checkCount(afterMs, 0);
      return end(job, { state: "back", afterMs });
    },
    lose: (job) => inOne(job.workspaceId, (table) => loseJob(table, job)),
    fail: (job, code, reason) => end(job, { state: "failed", code, reason }),
    isFailed: (job) => inOne(job.workspaceId, (table) => isFailedTry(table, job)),
    wakeDue: () => inAll("transaction", wakeDue),
    takeBack: () => inAll("transaction", takeBack),
    park: (job) => end(job, { state: "parked" }),
    wakeParked: (names) => inAll("transaction", (table) => wakeParked(table, names)),
    noteNames: (names) => inAll("transaction", (table) => noteNames(table, names)),
    failParked: () => inAll("transaction", failParked),
    removeFailed: () => inAll("transaction", removeFailed),
    removeCounts: () => inAll("transaction", removeCounts),
  };
}

function checkCount(value: number, least: number): void {
  if (!Number.isSafeInteger(value) || value < least) {
    throw new TypeError(`This has to be a whole number from ${least} on.`);
  }
}
