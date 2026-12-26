// Work at fixed times in a running app: which plan this process has, and what its worker does for it.
import { createHash } from "node:crypto";
import {
  type Database,
  DatabaseError,
  type Plan,
  type Runs,
  type ScheduleStore,
  scheduleStoreOf,
} from "@unpublished/database";
import { nextOf, type ScheduleWork, scheduleTimes } from "@unpublished/jobs";
import type { PreparedApp } from "../prepare/prepare.ts";

type WithJobs = Pick<PreparedApp, "jobs">;

const scheduled = ({ jobs }: WithJobs) =>
  [...jobs.values()].flatMap(({ name, schedule, runsAs = "" }) =>
    schedule === undefined ? [] : [{ name, says: schedule.says, role: runsAs }],
  );

/** The same for all servers of one release. An app without any work at fixed times has a plan too: it takes away that of before. */
export function planOf(app: WithJobs, release: string): Plan {
  const schedules = scheduled(app)
    .map(({ name, says }) => ({ name, says }))
    .toSorted((one, other) => (one.name < other.name ? -1 : 1));
  const hash = createHash("sha256")
    .update(JSON.stringify([release, schedules]))
    .digest("hex");
  return { id: `sha256:${hash}`, schedules };
}

export const runsOf = (app: WithJobs, plan: Plan, newId?: (workspaceId: string) => string): Runs => ({
  ...{ plan, times: scheduleTimes, roles: new Map(scheduled(app).map(({ name, role }) => [name, role])) },
  ...(newId && { newId }),
});

/** `signs`: those of this process, which began before with this plan in its row. */
export function scheduleWork(
  app: WithJobs,
  {
    database,
    plan,
    signs,
  }: { readonly database: Database; readonly plan: Plan; readonly signs: { readonly steadyMs: number } },
): ScheduleWork {
  const store: ScheduleStore = scheduleStoreOf(database);
  const runs = runsOf(app, plan);
  return {
    hasAny: plan.schedules.length > 0,
    async decide(signal) {
      if ((await store.decide(plan, signs.steadyMs)) === "not done") {
        await store.fill(plan, scheduleTimes, signal);
      }
    },
    makeRuns: () =>
      store.makeRuns(runs).catch((error: unknown) => {
        // Another server was faster too often. Nothing was written, and a second later the next look finds what is left.
        if (error instanceof DatabaseError && error.code === "database.conflict") {
          return { made: 0, isMore: false };
        }
        throw error;
      }),
    removeOld: () => store.removeOld(),
  };
}

/** When each work at fixed times of an app is due next, in its own zone. */
export const nextRuns = ({ jobs }: WithJobs, after: number, count: number) =>
  [...jobs.values()].flatMap(({ name, schedule }) =>
    schedule === undefined ? [] : [{ name, ...nextOf(schedule.says, after, count) }],
  );
