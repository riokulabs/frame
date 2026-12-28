// What each kind of fault allows, and nothing else. A server that a fault hits is not forgiven everything: a wrong answer in the middle
// of a fault is a mistake like any other.
import type { EndedEntry, FaultEntry, FaultKind, ServerEntry } from "../support/lists.ts";

interface FaultRule {
  /** Codes that a server may answer with while the fault hits it. "none" is no answer at all. */
  readonly answers: readonly string[];
  /** In milliseconds. The servers still need so long to notice that the fault is over. */
  readonly tailMs: number;
  /** Nothing can be saved meanwhile, so the time in which a request needs an end begins again after it. */
  readonly stopsAll?: true;
  /** Its open change goes on holding the record, so others hear `system.busy` for this one record. */
  readonly holdsRecords?: true;
  /** A try that was given up can still save its change after the next one was sent. */
  readonly savesLate?: true;
  /** So long somebody may wait for one answer. Absent: as long as without a fault, because the app could answer or be left out. */
  readonly longestWaitMs?: number;
  /** From the beginning of the fault until somebody else may begin a job of the server. Absent: nobody may. */
  readonly jobAgainMs?: number;
}

const [busy, unknown, inProgress] = ["system.busy", "system.outcome_unknown", "request.in_progress"];
/** The app says it when it has no connection, or lost it before it began to save. So nothing was saved. */
const away = "workspace.unavailable";
/** A server holds a job for 60 seconds and says so every 15, so it is free after 45 at the earliest. The rest is for a slow clock. */
const jobIsFree = 40_000;

/** The app itself ends a request after 30 seconds, whatever it waits for. */
const longestInApp = 32_000;

/** The tails are starting values: the first hours with each kind of fault show whether they fit. 60 seconds is the most. */
const rules: Readonly<Record<FaultKind, FaultRule>> = {
  killed: { answers: ["none"], tailMs: 0, jobAgainMs: jobIsFree },
  replaced: { answers: [], tailMs: 0, jobAgainMs: 0 },
  "standing still": {
    answers: ["none", busy, unknown, inProgress],
    tailMs: 15_000,
    longestWaitMs: 36_000, // It cannot say anything, so the sender gives up, after 35 seconds.
    holdsRecords: true,
    savesLate: true,
    jobAgainMs: jobIsFree,
  },
  // Here the app knows that nothing was saved, and has to say so.
  "connection cut": { answers: [busy, away], tailMs: 5_000, jobAgainMs: 0 },
  "connection cut while saving": { answers: [unknown, inProgress], tailMs: 5_000, jobAgainMs: 0 },
  "database killed": {
    answers: [busy, away, unknown, inProgress],
    tailMs: 30_000,
    longestWaitMs: longestInApp,
    stopsAll: true,
    jobAgainMs: 0,
  },
  "database away": {
    answers: [busy, away, unknown, inProgress],
    tailMs: 30_000,
    longestWaitMs: longestInApp,
    stopsAll: true,
    jobAgainMs: 0,
  },
  "silent network": {
    answers: [busy, unknown, inProgress],
    tailMs: 60_000,
    longestWaitMs: longestInApp,
    stopsAll: true,
    holdsRecords: true,
    savesLate: true,
    jobAgainMs: 0,
  },
  "slow network": { answers: [], tailMs: 10_000 },
  "disk full": {
    answers: [busy, unknown],
    tailMs: 30_000,
    longestWaitMs: longestInApp,
    stopsAll: true,
    jobAgainMs: 0,
  },
};

export interface Fault extends FaultRule {
  readonly kind: FaultKind;
  readonly at: number;
  /** Infinity, if it never was over. */
  readonly until: number;
  readonly servers: readonly string[];
}

/** Both lists together, by their beginning. */
export function faultsFrom(servers: readonly ServerEntry[], entries: Iterable<FaultEntry>): readonly Fault[] {
  const killed = servers.flatMap((entry) => {
    if (entry.event !== "killed") {
      return [];
    }
    const { server, at } = entry;
    const ready = servers.find((one) => one.event === "ready" && one.server === server && one.at >= at);
    return [{ kind: "killed" as const, at, until: ready?.at ?? Number.POSITIVE_INFINITY, servers: [server] }];
  });
  return [...killed, ...entries].map((one) => ({ ...rules[one.kind], ...one })).toSorted((a, b) => a.at - b.at);
}

export const isHit = ({ at, until, tailMs, servers }: Fault, server: string, from: number, to: number): boolean =>
  at <= to && until + tailMs >= from && servers.includes(server);

export const isAllowed = ({ answers }: Fault, { status, code }: Pick<EndedEntry, "status" | "code">): boolean =>
  answers.includes(status === undefined ? "none" : (code ?? ""));

/** No request lasts longer, so a fault that was over before that cannot have hit one that is still running. */
const longestLook = 900_000;

/** The faults that can matter now. The lists of a day are read from front to back, so the time never goes back by much. */
export class FaultsNearby {
  readonly #all: readonly Fault[];
  #nearby: readonly Fault[] = [];
  #lookedAt = Number.NEGATIVE_INFINITY;

  constructor(all: readonly Fault[]) {
    this.#all = all;
  }

  /** Those that hit this server at some time from `from` to `to`. `to` is the time of the entry that is read now. */
  hitting(server: string, from: number, to: number): readonly Fault[] {
    if (to - this.#lookedAt > 1000) {
      this.#lookedAt = to;
      this.#nearby = this.#all.filter(({ at, until, tailMs }) => at <= to + 2000 && until + tailMs >= to - longestLook);
    }
    return this.#nearby.length === 0 ? this.#nearby : this.#nearby.filter((one) => isHit(one, server, from, to));
  }
}
