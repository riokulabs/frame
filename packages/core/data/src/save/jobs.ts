// Saves the jobs that an action enqueued, and ends the job that runs it, in the transaction of the action.
import type { Json } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import { RaisedDataError } from "../error.ts";
import { atOnce, type Put } from "../held-writes.ts";
import { take } from "./made.ts";
import type { JobInTry, NewJob } from "./save.ts";

/** How `input` and `asker` are written. */
const form = 1;
/** For one statement. A row has 17 values, and both servers take 60,000. The text has to fit into one packet of MariaDB. */
const [mostRows, mostText] = [3_000, 4_000_000];

export async function writeJobs(
  session: Session,
  newId: () => string,
  jobs: readonly NewJob[],
  clock?: () => Date,
  put: Put = atOnce(session),
): Promise<void> {
  if (jobs.length === 0) {
    return;
  }
  // The workers compare it with the clock of the database, which can differ from that of this process. Only the test of an app
  // has one of its own, and then its jobs are compared with that.
  const now = clock?.().getTime() ?? Date.parse(await session.now());
  const rows = jobs.map(({ name, input, after, asker, secret = null, request, chain, upTo = null }) => {
    const at = stored("datetime", new Date(now + after * 1000).toISOString());
    return {
      ...{ workspace_id: session.workspaceId, id: newId(), name, state: after === 0 ? "waiting" : "later" },
      ...{ at, first_due: at, input: stored("json", input), asker: stored("json", asker as unknown as Json) },
      ...{
        secret,
        request,
        chain: chain === undefined ? null : stored("json", chain),
        up_to: upTo,
        try: 0,
        lost: 0,
        form,
      },
    };
  });
  let [from, text] = [0, 0];
  const write = async (to: number) => {
    const query = session.build.insertInto("sys_job").values(rows.slice(from, to));
    await put({ into: "sys_job", query, values: jobs.slice(from, to).map(({ input }) => input) });
    [from, text] = [to, 0];
  };
  for (const [index, { input }] of jobs.entries()) {
    const size = Buffer.byteLength(JSON.stringify(input));
    if (index > from && (index - from === mostRows || text + size > mostText)) {
      await write(index);
    }
    text += size;
  }
  await write(rows.length);
  const [first, ...others] = jobs.filter(({ chain }) => chain !== undefined);
  if (first !== undefined) {
    const { request, upTo = mostOfOneRequest } = first;
    await raiseCount(session, { request, upTo }, others.length + 1, new Date(now).toISOString());
  }
}

/** Unless a job in the chain states another number. */
export const mostOfOneRequest = 100_000;

/**
 * The last statement of a change, so others wait for this row only as long as saving takes, and never while they hold it and
 * want a record. Only what jobs start is counted: a request alone can start no more than 100 with each action.
 */
async function raiseCount(
  session: Session,
  { request, upTo }: { readonly request: string; readonly upTo: number },
  added: number,
  now: string,
): Promise<void> {
  const { build, rows, run, workspaceId } = session;
  const at = stored("datetime", now);
  const raise = async () =>
    1 ===
    (await run(
      build
        .updateTable("sys_job_count")
        .set((row) => ({ count: row("count", "+", added), at }))
        .where("workspace_id", "=", workspaceId)
        .where("request", "=", request)
        .where("count", "<=", upTo - added),
    ));
  if (await raise()) {
    return;
  }
  const tooMany = () => new RaisedDataError("job.too_many", "More jobs would follow from one request than may follow.");
  const own = build.selectFrom("sys_job_count").select("count").where("workspace_id", "=", workspaceId);
  if ((await rows(own.where("request", "=", request), { count: "integer" })).length === 0) {
    if (added > upTo) {
      throw tooMany();
    }
    // If somebody else adds it at the same moment, the change begins again and finds their row.
    await take(session, "sys_job_count", { workspace_id: workspaceId, request, count: added, at });
    return;
  }
  // Somebody else can have added it since the first raise found none. So only this one says that there is no room.
  if (!(await raise())) {
    throw tooMany();
  }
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
