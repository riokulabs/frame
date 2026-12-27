// An app with jobs in its database, and the real program that is asked about them.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { openDatabase, stored } from "@unpublished/database";
import { addressOf, appAfter, setup } from "./database-app.ts";
import { runBeside } from "./program.ts";

export const idOf = (number: number) => `019b0000-0000-7000-8000-${String(number).padStart(12, "0")}`;
/** Stands in what a job was given. Nobody may see it. */
export const secret = "s3cret";

export async function jobDesk(t: TestContext, before: (app: string) => void = () => {}) {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  before(app);
  const variables = addressOf(name);
  /** What a person sees, and the exit code. */
  const ask = async (args: readonly string[], more: Record<string, string> = {}) => {
    const { status, stdout, stderr } = await runBeside(app, args, { ...variables, ...more });
    assert.doesNotMatch(stdout + stderr, /s3cret/u, args.join(" "));
    return { status, lines: stdout.split("\n").slice(0, -1), stderr };
  };
  const database = async <T>(work: (open: Awaited<ReturnType<typeof openDatabase>>) => Promise<T>) => {
    const open = await openDatabase({ ...setup, name, max: 1 });
    return work(open).finally(() => open.close());
  };
  /** Jobs as a worker leaves them. */
  const add = (
    workspace: string,
    jobs: readonly { id: number; name?: string; state?: string; asker?: object; reason?: string }[],
  ) =>
    database((open) =>
      open.transaction(workspace, async ({ build, run }) => {
        const at = stored("datetime", "2026-12-01T08:00:00Z");
        const rows = jobs.map(
          ({ id, reason, name = "customer.tell", state = "failed", asker = { kind: "member", member: secret } }) => ({
            ...{ workspace_id: workspace, id: idOf(id), name, state, at, first_due: at, try: 3, lost: 0, form: 1 },
            ...{
              input: stored(
                "json",
                name === "customer.sweep"
                  ? { first: "2026-12-01T08:00:00.000Z", last: "2026-12-01T08:00:00.000Z" }
                  : { note: secret },
              ),
              asker: stored("json", asker as never),
              request: "r1",
              code: "job.failed",
              reason: reason ?? null,
            },
          }),
        );
        await run(build.insertInto("sys_job").values(rows));
      }),
    );
  return { app, name, variables, ask, add, database };
}
