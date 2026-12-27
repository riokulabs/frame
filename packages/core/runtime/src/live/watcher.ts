// Asks the database once a second what was saved, also by other servers, and tells those who listen here (RFC 68 rules 14,
// 16 and 17). Whether a listener may read any of it is decided behind this.
import type { ChangesAsked, DatabaseClock, SavedChange } from "@unpublished/database";

const everyMs = 1000;
/** Most saves are there at once. */
const shortMs = 10_000;
/** A save that takes long appears with an ID from when it was made. So now and then a look goes back further. */
const longMs = 90_000;
const everyLongMs = 15_000;
/** For a whole look. If so much was saved that it takes longer, whoever listens has to read again. */
const mostMs = 5000;

/**
 * What was saved in one company since the last time. `missed`: so much that nobody knows what. Nobody waits for what it
 * returns.
 */
export type Heard = (changes: readonly SavedChange[] | "missed") => unknown;
/** A second call does nothing. */
export type StopListening = () => void;

export interface WatcherOptions {
  readonly ask: (asked: ChangesAsked, signal: AbortSignal) => Promise<readonly SavedChange[]>;
  readonly clock: Pick<DatabaseClock, "ready" | "now">;
  /** For a look that failed, and for a listener that threw. The next look comes all the same. */
  readonly onFailure: (error: unknown) => void;
}
export interface Watcher {
  /**
   * Fulfilled when one look has found what was there before. That is not told, and all that appears later is, also if it was
   * begun before. Rejects if this look fails.
   */
  listen(workspaceId: string, heard: Heard): Promise<StopListening>;
  /** Fulfilled when nothing is asked any more. */
  stop(): Promise<void>;
}

interface Company {
  readonly listeners: Set<{ readonly heard: Heard }>;
  /** What was found, with the time of its commit, for as long as a look can find it again. */
  readonly found: Map<string, number>;
  readonly first: PromiseWithResolvers<void>;
  isKnown: boolean;
}

export function makeWatcher({ ask, clock, onFailure }: WatcherOptions): Watcher {
  const companies = new Map<string, Company>();
  const stopping = new AbortController();
  const { signal } = stopping;
  /** When the last looks began that succeeded. */
  let last = { any: 0, long: 0 };
  /** A second is over since the last look began. */
  let isDue = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;

  const which = (isKnown: boolean) => [...companies].filter(([, company]) => company.isKnown === isKnown);
  /** What none of these companies has found before. */
  const newIn = async (
    some: readonly (readonly [string, Company])[],
    since: number,
    now: Date,
    until: AbortSignal = signal,
  ) => {
    const workspaceIds = some.map(([id]) => id);
    const changes = await ask({ workspaceIds, since: new Date(since), now }, until);
    const byCompany = Map.groupBy(changes, ({ workspaceId }) => workspaceId);
    return some.map(([id, company]) => {
      const fresh = (byCompany.get(id) ?? []).filter((change) => !company.found.has(keyOf(change)));
      for (const change of fresh) {
        company.found.set(keyOf(change), change.savedAt);
      }
      return { company, fresh };
    });
  };

  /** For companies to which nobody listened before. */
  async function lookFirst(some: readonly (readonly [string, Company])[]): Promise<void> {
    try {
      const now = await timeOf(clock);
      const isAlone = which(true).length === 0;
      // As far as the next long look goes back for all, so it finds nothing that is older than what this one has found.
      const long = isAlone ? now.getTime() : Math.min(last.long, now.getTime());
      await newIn(some, long - longMs, now);
      if (isAlone) {
        last = { any: now.getTime(), long: now.getTime() };
        waitForNext();
      }
      for (const [, company] of some) {
        company.isKnown = true;
        company.first.resolve();
      }
    } catch (error) {
      giveUp(some, error);
    }
  }

  function giveUp(some: readonly (readonly [string, Company])[], error: unknown): void {
    for (const [id, company] of some) {
      companies.delete(id);
      company.first.reject(error);
    }
  }

  async function look(some: readonly (readonly [string, Company])[]): Promise<void> {
    const now = await timeOf(clock);
    const began = now.getTime();
    const isLong = began - last.long >= everyLongMs;
    // From the last one that succeeded, so nothing is missing after the database was away.
    const since = isLong ? Math.min(last.long, began) - longMs : Math.min(last.any, began) - shortMs;
    const all = await inTime((until) => newIn(some, since, now, until), signal);
    last = { any: began, long: isLong ? began : last.long };
    const told = all ?? some.map(([, company]) => ({ company, fresh: "missed" as const }));
    for (const { company, fresh } of told) {
      tell(company, fresh, onFailure);
      if (isLong && all !== undefined) {
        forgetBefore(company, since);
      }
    }
  }

  /** One after the other, so a slow look never runs beside the next one. New listeners never hold up the others for long. */
  async function round(): Promise<void> {
    const waiting = which(false);
    if (waiting.length > 0) {
      await lookFirst(waiting);
    }
    const known = which(true);
    if (isDue && known.length > 0 && !signal.aborted) {
      waitForNext();
      await look(known).catch((error: unknown) => (signal.aborted ? undefined : onFailure(error)));
    }
  }

  function waitForNext(): void {
    isDue = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      isDue = true;
      begin();
    }, everyMs).unref();
  }
  function begin(): void {
    running ??= round().then(() => {
      running = undefined;
      const waiting = which(false);
      if (signal.aborted) {
        giveUp(waiting, signal.reason);
      } else if (waiting.length > 0 || (isDue && companies.size > 0)) {
        begin();
      }
    });
  }

  return {
    async listen(workspaceId, heard) {
      signal.throwIfAborted();
      const company = companies.get(workspaceId) ?? newCompany();
      companies.set(workspaceId, company);
      const listener = { heard };
      company.listeners.add(listener);
      if (!company.isKnown) {
        begin();
      }
      await company.first.promise;
      return () => {
        company.listeners.delete(listener);
        if (company.listeners.size === 0 && companies.get(workspaceId) === company) {
          companies.delete(workspaceId);
        }
      };
    },
    async stop() {
      stopping.abort();
      clearTimeout(timer);
      await running;
    },
  };
}

const newCompany = (): Company => ({
  ...{ listeners: new Set(), found: new Map(), first: Promise.withResolvers(), isKnown: false },
});
/** Nothing if it takes too long. Then it was broken off. */
async function inTime<Found>(look: (until: AbortSignal) => Promise<Found>, signal: AbortSignal) {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), mostMs).unref();
  try {
    return await look(AbortSignal.any([signal, limit.signal]));
  } catch (error) {
    if (limit.signal.aborted && !signal.aborted) {
      return undefined;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** No two changes of a record have the same version. */
const keyOf = ({ record, version }: SavedChange) => `${record} ${version}`;

async function timeOf(clock: WatcherOptions["clock"]): Promise<Date> {
  await clock.ready();
  return clock.now();
}

function tell({ listeners }: Company, changes: Parameters<Heard>[0], onFailure: (error: unknown) => void): void {
  if (changes.length === 0) {
    return;
  }
  for (const { heard } of listeners) {
    // Neither one that throws nor one that takes long stops the others.
    new Promise((resolve) => resolve(heard(changes))).catch(onFailure);
  }
}

/** The next long look goes back less far, so it cannot find these again. */
function forgetBefore({ found }: Company, moment: number): void {
  for (const [key, savedAt] of found) {
    if (savedAt < moment) {
      found.delete(key);
    }
  }
}
