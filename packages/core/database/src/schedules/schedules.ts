// The door of this folder: work at fixed times, as the database keeps it.
import { type Database, poolOf } from "../connect/connect.ts";
import { removeSchedules, type Table, tableOf } from "../jobs/jobs.ts";
import { inTransaction, inWorkspace } from "../transaction/transaction.ts";
import { beginRun, type Due, type MadeRuns, makeRuns, type Runs } from "./due.ts";
import { decide, fillRows, noteFilled, type Plan } from "./plans.ts";
import type { ScheduleTimes } from "./table.ts";

export { type Due, dueIn, type MadeRuns, type Runs } from "./due.ts";
export { type FailedJob, type FailedJobs, failedJobsOf, type OpenState } from "./failed.ts";
export { type RunState, type ScheduleShown, type SchedulesShown, schedulesIn } from "./overview.ts";
export { addRowsOf, type Plan } from "./plans.ts";
export type { PlannedSchedule, ScheduleTimes } from "./table.ts";
export { type FailingSchedule, type WorkNow, workNow } from "./work-now.ts";

/** Each function is a transaction of its own, unless it says otherwise. All times are those of the database. */
export interface ScheduleStore {
  /**
   * With the start and with every sign of life, after `announce`. `another`: a newer release decides. `not done`: this one does,
   * and some company may not have its rows yet, so call `fill`. `steadyMs`: how long this process gave its signs without a gap.
   */
  decide(plan: Plan, steadyMs: number): Promise<"done" | "not done" | "another">;
  /** Gives every company the rows of this plan, 1,000 in one transaction. It stops when another plan decides, or on `signal`. */
  fill(plan: Plan, times: ScheduleTimes, signal?: AbortSignal): Promise<void>;
  /** Makes a run of what is due, for at most 500 rows. Call it again as long as there may be more. */
  makeRuns(runs: Runs): Promise<MadeRuns>;
  /** Right before the code of a run. Gives for which times it stands, or nothing if it is not the last one of its schedule. */
  begin(run: { readonly workspaceId: string; readonly name: string; readonly id: string }): Promise<Due | undefined>;
  /** Those that no release which decides has had for 30 days are gone now, at most 1,000. Call it again until it gives fewer. */
  removeOld(): Promise<number>;
}

/** Before every other ID. */
const first = "00000000-0000-0000-0000-000000000000";

/** `now` is only for the test of an app, whose clock stands still. */
export function scheduleStoreOf(database: Database, now?: () => Date): ScheduleStore {
  const pool = poolOf(database);
  const { engine } = database;
  const inAll = <T>(run: (table: Table) => Promise<T>) =>
    inTransaction(engine, pool, "transaction", (query, work) => run(tableOf(engine, query, work, now)));
  return {
    decide: (plan, steadyMs) => inAll((table) => decide(table, plan, steadyMs)),
    async fill(plan, times, signal) {
      for (let after: string | undefined = first; after !== undefined && !signal?.aborted; ) {
        const from: string = after;
        after = await inAll((table) => fillRows(table, plan, times, from));
        if (after === "end") {
          await inAll((table) => noteFilled(table, plan.id));
          return;
        }
      }
    },
    makeRuns: (runs) => inAll((table) => makeRuns(table, runs)),
    begin: (run) =>
      inWorkspace(engine, pool, "transaction", run.workspaceId, (query, work) =>
        beginRun(tableOf(engine, query, work, now), run),
      ),
    removeOld: () => inAll(removeSchedules),
  };
}
