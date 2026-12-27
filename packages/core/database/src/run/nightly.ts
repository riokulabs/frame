// What a running app does in its database each night: it makes the next months of the history, deletes old repeat
// keys, empties the trash, and takes old months out of the history (RFC 63).
import type { Database } from "../connect/connect.ts";
import { DatabaseError, isConflict } from "../transaction/transaction.ts";
import { usualWaits } from "./carry-out.ts";
import { isAway } from "./is-away.ts";
import { makeMissingMonths } from "./missing-months.ts";
import type { HistoryMonth } from "./months-there.ts";
import { deleteOldKeys } from "./old-keys.ts";
import { emptyOldMonths, type KeptDays } from "./old-months.ts";
import { emptyOldTrash } from "./old-trash.ts";

const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
/** With fewer, it is said at once: an app that is started again each day never fails for days. */
const enoughMonths = 3;

/** `held`: another program, such as a backup, has a table for itself. `not_allowed`: the account lacks a right. */
export const nightReasons = ["held", "not_allowed", "other"] as const;
export interface NightProblem {
  readonly work: "months" | "old_keys" | "old_trash" | "old_months";
  readonly reason: (typeof nightReasons)[number];
  readonly code: string;
  /** How many months the history has after the one of now, if that is known. */
  readonly months?: number;
}
/** Months that are old enough and still full, because only one goes each night. Said each night. */
export interface MonthsWaiting {
  readonly waiting: readonly HistoryMonth[];
}
export interface NightlyWork {
  /** Lets the step that runs come to its end, and begins no other one. */
  stop(): Promise<void>;
}
/** A test makes them shorter. */
export interface NightLimits {
  /** Before each further try for a month, when somebody holds the table. */
  readonly pausesMs: readonly number[];
  readonly untilNextMs: () => number;
  /** After a night that failed. So it comes past a backup that takes as long as the night. */
  readonly againMs: number;
  /** For so long it fails in silence. */
  readonly patienceMs: number;
  /** Then it is said once in this time. */
  readonly sayMs: number;
}

const usualLimits: NightLimits = {
  pausesMs: usualWaits.pausesMs,
  /** Some time from 2 to 4 in the night, in UTC. Not at the same moment on each server. */
  untilNextMs: () => dayMs - ((Date.now() - 2 * hourMs) % dayMs) + Math.random() * 2 * hourMs,
  ...{ againMs: hourMs, patienceMs: 3 * dayMs, sayMs: dayMs },
};

interface Outcome {
  readonly error?: unknown;
  readonly waiting?: readonly HistoryMonth[];
  readonly months?: number;
}

interface Failing {
  readonly since: number;
  saidAt?: number;
}
interface NightJob {
  readonly work: NightProblem["work"];
  readonly run: () => Promise<Outcome>;
  failing?: Failing | undefined;
}

function isToSay({ since, saidAt }: Failing, { patienceMs, sayMs }: NightLimits, months: number | undefined): boolean {
  const now = performance.now();
  const isUrgent = now - since >= patienceMs || (months !== undefined && months < enoughMonths);
  return isUrgent && (saidAt === undefined || now - saidAt >= sayMs);
}

/** Works now and each night. It does not keep the program alive. Without `kept`, the history stays as it is. */
export function startNightlyWork(
  database: Database,
  onProblem: (problem: NightProblem | MonthsWaiting) => void,
  kept: KeptDays | undefined,
  limits: NightLimits = usualLimits,
): NightlyWork {
  const stop = new AbortController();
  const { signal } = stop;
  const works: readonly NightJob[] = [
    {
      work: "months",
      run: async () => {
        const { ahead, error } = await makeMissingMonths(database, limits.pausesMs, signal);
        return { months: ahead, error };
      },
    },
    {
      work: "old_keys",
      run: async () => {
        await deleteOldKeys(database, signal);
        return {};
      },
    },
    {
      work: "old_trash",
      run: async () => {
        await emptyOldTrash(database, signal);
        return {};
      },
    },
    // After the trash: a record that has left it can lose the row that keeps its ID in the same night.
    ...(kept === undefined
      ? []
      : [{ work: "old_months" as const, run: () => emptyOldMonths(database, kept, limits.pausesMs, signal) }]),
  ];

  /** Says what has to be said of one piece of work. Gives whether it went well. */
  const report = (one: NightJob, { error, months, waiting = [] }: Outcome): boolean => {
    if (waiting.length > 0) {
      onProblem({ waiting });
    }
    if (error === undefined) {
      one.failing = undefined;
      return true;
    }
    one.failing ??= { since: performance.now() };
    if (isToSay(one.failing, limits, months) && !isAway(error)) {
      one.failing.saidAt = performance.now();
      onProblem({ work: one.work, ...reasonOf(error), ...(months !== undefined && { months }) });
    }
    return false;
  };

  /** Whether all went well. */
  const workOnce = async (): Promise<boolean> => {
    let isGood = true;
    for (const one of works) {
      const outcome = await one.run().catch((thrown: unknown): Outcome => ({ error: thrown }));
      if (signal.aborted) {
        return true;
      }
      isGood = report(one, outcome) && isGood;
    }
    return isGood;
  };

  let timer: NodeJS.Timeout | undefined;
  let running = Promise.resolve();
  const begin = () => {
    running = workOnce()
      .catch(() => false)
      .then((isGood) => {
        if (!signal.aborted) {
          timer = setTimeout(begin, isGood ? limits.untilNextMs() : limits.againMs).unref();
        }
      });
  };
  begin();
  return {
    async stop() {
      stop.abort();
      clearTimeout(timer);
      await running;
    },
  };
}

/** PostgreSQL has texts, MariaDB has numbers: for a table, a column, a procedure and a whole database. */
const lacksRight: ReadonlySet<string | number> = new Set(["42501", 1142, 1143, 1370, 1044]);

function reasonOf(error: unknown): Pick<NightProblem, "reason" | "code"> {
  if (!(error instanceof DatabaseError)) {
    return { reason: "other", code: "system.unexpected" };
  }
  const { code, cause } = error;
  if (isConflict(error)) {
    return { reason: "held", code };
  }
  return { reason: cause !== undefined && lacksRight.has(cause.code) ? "not_allowed" : "other", code };
}
