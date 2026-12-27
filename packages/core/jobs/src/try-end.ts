// What happens to a job after a try: it is over, or it is tried again.
import { AmountError, CallError, PluginError, RefusedByCode, ServiceError } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { DatabaseError, type TakenJob } from "@unpublished/database";
import type { KnownJob } from "./catalog.ts";

/** Ends a job for good. Trying again would not help. */
export class JobEnded extends Error {
  readonly code: string;
  /** Is kept with the job, so it can hold nothing that somebody typed. */
  readonly reason: string | undefined;

  constructor(code: string, message: string, options?: ErrorOptions & { readonly reason?: string | undefined }) {
    super(message, options);
    this.code = code;
    this.reason = options?.reason;
  }
}

/** Something that the next try can find in another state, such as a record that has gone since the code read its list. */
export class NotYetPossible extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** Ends the job, and saves what it started. `false`: it is over already, or another process has it. */
export type SaveEnd = () => Promise<boolean>;

export type TryEnd =
  | { readonly how: "done"; readonly save?: SaveEnd | undefined }
  | { readonly how: "failed"; readonly code: string; readonly reason?: string; readonly error?: unknown }
  | { readonly how: "again"; readonly code: string; readonly error?: unknown }
  /** It was no try. */
  | { readonly how: "back"; readonly afterMs: number; readonly code?: string };

const withoutConnectionMs = 5_000;
/** All connections are in use, or the server is away, such as while it starts anew. */
const noConnection: ReadonlySet<string> = new Set(["database.busy", "database.unavailable"]);
/** Of its own reading: whoever may not see a record now will not see it a minute later. */
const refusedReading: ReadonlySet<string> = new Set(["data.not_found", "access.denied"]);
const ours = [DataError, DatabaseError, CallError, AmountError, ServiceError, PluginError] as const;

/** Before any code of the job has run, a missing connection is not its fault. After that, it is an error like any other. */
export function endBeforeCode(error: unknown): TryEnd {
  return error instanceof DatabaseError && noConnection.has(error.code)
    ? { how: "back", afterMs: withoutConnectionMs, code: error.code }
    : endWith(error);
}

/** After these, the end of a job is written once more, and its code does not run again: if the job is still ours, nothing was saved. */
const tryToSaveAgain: ReadonlySet<string> = new Set([...noConnection, "database.conflict", "database.outcome_unknown"]);
export const canSaveAgain = (error: unknown): boolean =>
  error instanceof DatabaseError && tryToSaveAgain.has(error.code);

export function endWith(error: unknown): TryEnd {
  if (error instanceof JobEnded) {
    const { code, reason } = error;
    return { how: "failed", code, ...(reason !== undefined && { reason }), error };
  }
  if (error instanceof NotYetPossible) {
    return { how: "again", code: error.code, error };
  }
  if (error instanceof RefusedByCode) {
    return { how: "failed", code: "action.refused", error };
  }
  // The code of a stranger could hold anything, also a value, and this one is saved. Code can make an error of ours too.
  const code = ours.some((kind) => error instanceof kind) ? (error as { readonly code?: unknown }).code : undefined;
  const isRefused = error instanceof DataError && refusedReading.has(error.code);
  return { how: isRefused ? "failed" : "again", code: isCode(code) ? code : "job.failed", error };
}

const isCode = (code: unknown): code is string => typeof code === "string" && /^[a-z]{1,20}\.[a-z_]{1,40}$/.test(code);

const [firstLimitMs, longestLimitMs] = [5_000, 3_600_000];

/**
 * In how many milliseconds the next try is due, or nothing if this was the last one. `random` is from 0 up to 1, so that jobs
 * that failed together do not come back together.
 */
export function nextTryAfter(
  job: Pick<TakenJob, "try" | "sinceDueMs">,
  until: KnownJob["until"],
  random: number,
): number | undefined {
  const afterMs = Math.floor(random * Math.min(firstLimitMs * 2 ** (job.try - 1), longestLimitMs));
  if ("tries" in until) {
    return job.try < until.tries ? afterMs : undefined;
  }
  // The last try is due when the time is over, and not after it.
  const leftMs = timeLeft(job, until);
  return leftMs > 0 ? Math.min(afterMs, Math.ceil(leftMs)) : undefined;
}

/** In milliseconds. It goes on while a job is put back. Without a time, there is always some left. */
export const timeLeft = ({ sinceDueMs }: Pick<TakenJob, "sinceDueMs">, until: KnownJob["until"]): number =>
  "tries" in until ? Number.POSITIVE_INFINITY : until.seconds * 1_000 - sinceDueMs;
