// What happens to a job after a try: it is over, or it is tried again.
import { AmountError, CallError, PluginError, RefusedByCode, ServiceError } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { DatabaseError, type TakenJob } from "@unpublished/database";
import type { KnownJob } from "./catalog.ts";

/** Ends a job for good. Trying again would not help. */
export class JobEnded extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export type TryEnd =
  | { readonly how: "done" }
  | { readonly how: "failed" | "again"; readonly code: string; readonly error?: unknown }
  /** It was no try. */
  | { readonly how: "back"; readonly afterMs: number };

const withoutConnectionMs = 5_000;
/** Of its own reading: whoever may not see a record now will not see it a minute later. */
const refusedReading: ReadonlySet<string> = new Set(["data.not_found", "access.denied"]);
const ours = [DataError, DatabaseError, CallError, AmountError, ServiceError, PluginError] as const;

export function endWith(error: unknown): TryEnd {
  if (error instanceof JobEnded) {
    return { how: "failed", code: error.code, error };
  }
  if (error instanceof RefusedByCode) {
    return { how: "failed", code: "action.refused", error };
  }
  if (error instanceof DatabaseError && error.code === "database.busy") {
    return { how: "back", afterMs: withoutConnectionMs };
  }
  // The code of a stranger could hold anything, also a value, and this one is saved.
  const code = ours.some((kind) => error instanceof kind) ? (error as { readonly code?: unknown }).code : undefined;
  const isRefused = error instanceof DataError && refusedReading.has(error.code);
  return { how: isRefused ? "failed" : "again", code: typeof code === "string" ? code : "job.failed", error };
}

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
  const leftMs = until.seconds * 1_000 - job.sinceDueMs;
  return leftMs > 0 ? Math.min(afterMs, Math.ceil(leftMs)) : undefined;
}
