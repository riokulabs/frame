// Saves the jobs that an action enqueued, and ends the job that runs it, in the transaction of the action.
import type { Json } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import type { JobInTry, NewJob } from "./save.ts";

/** How `input` and `asker` are written. */
const form = 1;

export async function writeJobs(
  session: Session,
  newId: () => string,
  jobs: readonly NewJob[],
  clock?: () => Date,
): Promise<void> {
  if (jobs.length === 0) {
    return;
  }
  // The workers compare it with the clock of the database, which can differ from that of this process. Only the test of an app
  // has one of its own, and then its jobs are compared with that.
  const now = clock?.().getTime() ?? Date.parse(await session.now());
  const rows = jobs.map(({ name, input, after, asker, secret = null, request }) => {
    const at = stored("datetime", new Date(now + after * 1000).toISOString());
    return {
      ...{ workspace_id: session.workspaceId, id: newId(), name, state: after === 0 ? "waiting" : "later" },
      ...{ at, first_due: at, input: stored("json", input), asker: stored("json", asker as unknown as Json) },
      ...{ secret, request, try: 0, lost: 0, form },
    };
  });
  await session.run(session.build.insertInto("sys_job").values(rows));
}

/**
 * One statement locks the row, compares the token and takes the row away. Whoever wants to end or to keep the same job waits for
 * this transaction. If it is undone, the row is there as before.
 */
export async function endJob({ build, run, workspaceId }: Session, { id, token }: JobInTry): Promise<boolean> {
  const count = await run(
    build
      .deleteFrom("sys_job")
      .where("workspace_id", "=", workspaceId)
      .where("id", "=", id)
      .where("state", "=", "running")
      .where("token", "=", token),
  );
  return count === 1;
}
