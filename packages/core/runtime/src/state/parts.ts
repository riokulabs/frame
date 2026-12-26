// What the state looks at, and what it says to whoever has to repair it.
import type { AppState } from "@unpublished/contracts";
import { DatabaseError, type LookedAt, lookAtDatabases, workNow } from "@unpublished/database";
import type { Log } from "../observe/observe.ts";
import type { Found, Look } from "./watched.ts";

type Part<Name extends keyof AppState> = Exclude<AppState[Name], undefined | string>;

/** Work that is due for longer than this is a problem. */
const mostDueMs = 60_000;

export const databaseLook =
  (databases: LookedAt): Look<Part<"database">> =>
  async (signal) => {
    const { engine } = databases.database;
    try {
      const problem = await lookAtDatabases(databases, signal);
      return problem === undefined
        ? { status: "ok", engine }
        : { status: "problem", engine, code: problem.code, fix: problem.fix };
    } catch (error) {
      // One that answers "I am full" is there, and one that did not answer in time may be.
      if (signal.aborted || !(error instanceof DatabaseError) || error.code !== "database.unavailable") {
        return { status: "unknown", engine };
      }
      const control = databases.control === undefined ? "" : ", also the one with the list of workspaces";
      const fix = `check that the database runs${control}, and that its address, account, password and TLS are right.`;
      return { status: "problem", engine, code: error.code, fix };
    }
  };

export const jobsLook =
  ({ database }: Pick<LookedAt, "database">, answerMs: number): Look<Part<"jobs">> =>
  async (signal) => {
    const { oldestMs, failed, schedules } = await workNow(database, signal, answerMs);
    const isLate = oldestMs !== undefined && oldestMs > mostDueMs;
    const fixes = [
      ...(isLate
        ? ["look whether a process of the app runs that has places for jobs, and in its log for what holds them up."]
        : []),
      ...(schedules.length > 0
        ? ["repair what the code of the schedule names, and start its failed run again with `jobs retry --name`."]
        : []),
    ];
    return {
      status: fixes.length === 0 ? "ok" : "problem",
      ...(oldestMs !== undefined && { oldestSeconds: Math.floor(oldestMs / 1_000) }),
      ...{ failed, schedules },
      ...(fixes.length > 0 && { fix: fixes.join(" Also: ") }),
    };
  };

export const logLook =
  (log: Pick<Log, "state">): Look<Part<"log">> =>
  () => {
    const { isClosed, dropped } = log.state();
    if (isClosed) {
      const fix = "start the app again, with something that reads its standard output.";
      return { status: "problem", dropped, fix };
    }
    return dropped === 0
      ? { status: "ok", dropped }
      : { status: "problem", dropped, fix: "look at what reads the standard output of the app: it is too slow." };
  };

/** Nothing sends them yet, and that is no problem. */
export const numbersLook: Look<Part<"numbers">> = (): Found<Part<"numbers">> => ({ status: "ok", sending: false });
