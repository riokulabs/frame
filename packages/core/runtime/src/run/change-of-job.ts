// Runs a job with `writes`: in the transaction of its action, which ends the job too.
import type { Asker } from "@unpublished/access";
import type { ActionFailure, ActionRequest, Beforehand, RouteFunction, Runner } from "@unpublished/actions";
import type { DataErrorCode } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import { DatabaseError, type TakenJob } from "@unpublished/database";
import { statusOf } from "@unpublished/http";
import { JobEnded } from "@unpublished/jobs";

type Code = (...given: Parameters<RouteFunction>) => unknown;

interface ChangeOfJob {
  readonly taken: TakenJob;
  /** What those that it starts get from it. */
  readonly running: NonNullable<ActionRequest["job"]>;
  /** The person, or the role of the job. */
  readonly asker: Asker;
  readonly before: Beforehand;
  /** Called each time that the code of the job begins. */
  readonly begins: () => void;
}

/** Fulfilled when the change and the end of the job are saved. Rejects if nothing was, with what the code threw as it is. */
export async function runChangeOfJob(
  runner: Pick<Runner, "runRoute">,
  { taken, running, asker, before, begins }: ChangeOfJob,
  code: Code,
): Promise<void> {
  const { workspaceId, name, input } = taken;
  let thrown: { readonly failure: ActionFailure; readonly error: unknown } | undefined;
  let hasBegun = false;
  const change: RouteFunction = async (ctx, values) => {
    thrown = undefined;
    hasBegun = true;
    begins();
    try {
      await code(ctx, values);
      return { ok: true };
    } catch (error) {
      // Not thrown on: the runner would report it, and the worker says it already.
      const failure = { ok: false, code: "action.failed", message: "" } as const;
      thrown = { failure, error };
      return failure;
    }
  };
  const request = {
    workspaceId,
    asker,
    action: name,
    input,
    cause: "job",
    job: running,
  } as const;
  const ended = await runner.runRoute(request, change, before);
  if (ended.ok) {
    return;
  }
  throw thrown?.failure === ended ? thrown.error : errorFor(ended, hasBegun, thrown?.error);
}

/** Somebody else was faster, so the same can work a moment later. */
const collided: ReadonlySet<string> = new Set(["request.in_progress", "data.conflict", "data.version_conflict"]);
const withoutConnection: ReadonlySet<string> = new Set(["system.busy", "workspace.unavailable"]);

/** What the action refused would be refused again, unless the fault is ours. */
function errorFor({ code, message }: ActionFailure, hasBegun: boolean, cause: unknown): Error {
  // No caller ever hears `job.too_many`, so `statusOf` does not know it.
  if (code === "job.too_many" || (statusOf(code).status < 500 && !collided.has(code))) {
    return new JobEnded(code, message, { cause });
  }
  // Without a connection, none of its code ran, so this was no try. The worker gets the error, and no code of the app does,
  // so its code can be one that `data` never gives.
  return !hasBegun && withoutConnection.has(code)
    ? new DatabaseError("database.busy", message)
    : new RaisedDataError(code as DataErrorCode, message);
}
