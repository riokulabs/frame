// Whether the code around an action forgot to wait for something that was refused (RFC 11 rule 52).
import type { CatalogAction } from "@unpublished/contracts";
import { type ActionFailure, failure } from "./answer.ts";
import type { Hook } from "./hook-order.ts";
import type { RunnerOptions } from "./make-runner.ts";

/** One for each request, over all its tries. */
export interface Watch {
  /** Runs a before hook, also one of a called action. What it forgets counts until the action is saved. */
  hook<T>(action: string, hook: Pick<Hook, "id" | "optional">, run: () => T): T;
  /** Runs one try. `look` says why the action may not be saved. No code may run in the try after it. */
  attempt<T>(action: CatalogAction, run: (look: () => Promise<ActionFailure | undefined>) => Promise<T>): Promise<T>;
}

/** Where nobody listens to such promises, nothing is known of them, and an action is saved without a look. */
const blind: Watch = { hook: (_action, _hook, run) => run(), attempt: (_, run) => run(async () => undefined) };

export function makeWatch({ inOwnContext }: Pick<RunnerOptions, "inOwnContext">): Watch {
  if (inOwnContext === undefined) {
    return blind;
  }
  const hooks: { readonly action: string; readonly hook: string; readonly isClean: () => boolean }[] = [];
  return {
    hook: (action, { id, optional }, run) =>
      inOwnContext({ action, hook: id }, (isClean) => {
        if (!optional) {
          hooks.push({ action, hook: id, isClean });
        }
        return run();
      }),
    attempt: ({ name, source }, run) =>
      inOwnContext({ action: name }, (isClean) =>
        run(async () => {
          if (source !== "code" && hooks.length === 0) {
            return undefined; // No code of the app or of a plugin ran.
          }
          // Node.js says only then that nobody handles a promise.
          await new Promise((resolve) => setImmediate(resolve));
          const forgetful = hooks.find((one) => !one.isClean());
          if (forgetful !== undefined) {
            return failure("action.hook_failed", { action: forgetful.action, hook: forgetful.hook });
          }
          return isClean() ? undefined : failure("action.failed");
        }),
      ),
  };
}
