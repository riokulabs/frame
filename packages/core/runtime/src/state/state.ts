// The state of a running app (RFC 30 rules 32 to 38). It looks by itself, so it can say since when something is wrong, and
// again at each question.
import type { AppState, StatePart } from "@unpublished/contracts";
import type { LookedAt } from "@unpublished/database";
import type { Log } from "../observe/observe.ts";
import { databaseLook, jobsLook, logLook, numbersLook } from "./parts.ts";
import { WatchedPart, type WatchOptions } from "./watched.ts";

export interface StateOptions extends WatchOptions {
  readonly everyMs: number;
}
export const usualStateOptions: StateOptions = { everyMs: 15_000, answerMs: 5_000, now: Date.now };

export interface StateSources {
  readonly release: string;
  /** Absent in an app without a database. */
  readonly databases?: LookedAt;
  readonly log: Pick<Log, "state">;
}

export interface WatchedState {
  /** Looks at all parts at once. Whoever asks while a look goes on gets its answer. */
  ask(): Promise<AppState>;
  /** Call it before the database is closed. Nobody may ask after that. */
  stop(): Promise<void>;
}

/** Looks for the first time at once. It does not keep the program alive. */
export function watchState(
  { release, databases, log }: StateSources,
  options: StateOptions = usualStateOptions,
): WatchedState {
  const parts = {
    ...(databases && {
      database: new WatchedPart(
        databaseLook(databases),
        { status: "unknown", engine: databases.database.engine },
        options,
      ),
      jobs: new WatchedPart(jobsLook(databases, options.answerMs), { status: "unknown" }, options),
    }),
    log: new WatchedPart(logLook(log), { status: "unknown", dropped: 0 }, options),
    numbers: new WatchedPart(numbersLook, { status: "unknown", sending: false }, options),
  };
  let asking: Promise<AppState> | undefined;
  const look = async (): Promise<AppState> => {
    const [database, jobs, ofLog, numbers] = await Promise.all([
      ...([parts.database?.ask(), parts.jobs?.ask()] as const),
      ...([parts.log.ask(), parts.numbers.ask()] as const),
    ]);
    const found = { ...(database && { database }), ...(jobs && { jobs }), log: ofLog, numbers };
    return { status: wholeOf(Object.values(found)), release, ...found };
  };
  const ask = () => {
    asking ??= look().finally(() => {
      asking = undefined;
    });
    return asking;
  };
  const timer = setInterval(ask, options.everyMs).unref();
  void ask();
  return {
    ask,
    async stop() {
      clearInterval(timer);
      await Promise.all(Object.values(parts).map((part) => part.stop()));
    },
  };
}

function wholeOf(parts: readonly StatePart[]): StatePart["status"] {
  const has = (status: StatePart["status"]) => parts.some((part) => part.status === status);
  if (has("problem")) {
    return "problem";
  }
  return has("unknown") ? "unknown" : "ok";
}
