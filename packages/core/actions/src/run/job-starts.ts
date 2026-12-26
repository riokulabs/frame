// What a job starts that changes no record. It is saved in one transaction with the end of the job, once its code is done.
import { randomUUIDv7 } from "node:crypto";
import type { Asker, Principal } from "@unpublished/access";
import type { ActionContext } from "@unpublished/contracts";
import type { Attempt } from "@unpublished/data";
import { chainOf, reportTooMany } from "./chain.ts";
import { type Author, areHidden, enqueuedBy, hiddenFromJob } from "./later.ts";
import { JobForNobody, type RunningJob, type World } from "./perform.ts";

const mostStarted = 10_000;

export interface StartingJob extends RunningJob {
  readonly workspaceId: string;
  readonly name: string;
  readonly owner: string;
  /** With whose rights it runs: the person, or its role. */
  readonly asker: Asker;
}

/** Ends the job and starts the others. `false`: the job is over, or another process has it, and nothing was saved. */
export type EndWithStarts = () => Promise<boolean>;

export interface JobStarts {
  readonly later: ActionContext["later"];
  /** The code has come to its end. Nothing if it has started no job. Throws what `later` refused, also if the code caught it. */
  end(): EndWithStarts | undefined;
  /** From now on `later` throws. */
  close(): void;
}

/**
 * Once more at the end: whoever was suspended while the code ran, or whose token was stopped or has ended, starts nothing. A job
 * with a role would not notice it, because it looks at nobody. The role of a job always counts.
 */
async function refuseIfEnded(
  attempt: Pick<Attempt, "secretCounts">,
  asking: readonly Principal[],
  asker: Asker,
  secret: string | undefined,
): Promise<void> {
  if (asking.length === 0) {
    throw new JobForNobody("auth.principal_inactive", "Whoever caused this job is not active any more.");
  }
  if (asker.kind === "token" && !(secret !== undefined && (await attempt.secretCounts(asker.token, secret)))) {
    throw new JobForNobody("auth.token_ended", "The token that caused this job was stopped, or it has ended.");
  }
}

export function startsOf(world: World, { workspaceId, name, owner, asker, ...job }: StartingJob): JobStarts {
  const by: Author = { name, owner };
  let asking: Awaited<ReturnType<World["principalsOf"]>> = [];
  const from = { name, chain: chainOf(name, job.chain), job };
  const { request } = job;
  const { later, jobs, named } = enqueuedBy(world, {
    ...{ asker, asking: () => asking, secret: undefined, request, from, most: mostStarted },
  });
  let refused: { readonly error: unknown } | undefined;
  let isOver = false;
  const save: EndWithStarts = async () => {
    const newId = world.newIds?.(workspaceId) ?? (() => randomUUIDv7());
    const isSaved = await world.data
      .attempt(
        workspaceId,
        async (attempt) => {
          if (!(await attempt.endJob(job))) {
            return false;
          }
          asking = await world.principalsOf(attempt.at, asker);
          await refuseIfEnded(attempt, asking, asker, job.startedBy.secret);
          if (await areHidden(world, attempt, named())) {
            throw hiddenFromJob();
          }
          await attempt.startJobs(jobs, newId);
          return true;
        },
        // Whoever waits for this end keeps the job meanwhile, and nobody else ends it.
        new AbortController().signal,
      )
      .catch((error: unknown) => {
        reportTooMany(world, by, error, job.upTo);
        throw error;
      });
    if (isSaved && jobs.some(({ after }) => after === 0)) {
      world.onJobDue?.();
    }
    return isSaved;
  };
  return {
    later(...given) {
      if (isOver) {
        throw new TypeError(
          `The job ${name} has ended, so it can start no other one. Call later before its code ends.`,
        );
      }
      try {
        later(by, ...given);
      } catch (error) {
        refused ??= { error };
        throw error;
      }
    },
    end() {
      if (refused !== undefined) {
        throw refused.error;
      }
      return jobs.length === 0 ? undefined : save;
    },
    close() {
      isOver = true;
    },
  };
}
