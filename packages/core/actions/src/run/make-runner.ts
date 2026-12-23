// Makes what runs the actions of an app (RFC 23).
import type { Access, Asker, Principal } from "@unpublished/access";
import {
  type ActionDefinition,
  type Actions,
  type DataAccess,
  type HookDefinition,
  type PluginContext,
  safeText,
} from "@unpublished/contracts";
import type { At, RecordStore } from "@unpublished/data";
import type { Model } from "@unpublished/schema";
import { type ActionAnswer, type ActionFailure, outputChecker } from "./answer.ts";
import { type HookProblem, orderHooks, type RestingHook } from "./hook-order.ts";
import type { GivenHook } from "./read-hook.ts";
import { type ActionRequest, dryRun, runAction } from "./run-action.ts";

export type { HookProblem } from "./hook-order.ts";

/** For whom and where the code of a plugin runs. */
export interface PluginRun {
  readonly workspaceId: string;
  readonly bearers: readonly Principal[];
  readonly data: DataAccess;
}

/** Nobody may write `error` anywhere without looking for secrets first (RFC 11 rules 41 to 47): code made its text. */
export interface ActionReport {
  readonly action: string;
  readonly hook?: string;
  /** The one that the caller got. */
  readonly number?: string;
  readonly error: unknown;
}

export interface Runner {
  runAction(request: ActionRequest): Promise<ActionAnswer>;
  dryRun(request: Omit<ActionRequest, "key">): Promise<ActionFailure>;
}

export interface RunnerOptions {
  readonly actions: Actions;
  /** The one from which `actions` was made. */
  readonly model: Model;
  /** The keys of all enabled plugins. */
  readonly plugins: readonly string[];
  /** The function of each action from code, by its name. */
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>;
  readonly hooks: readonly GivenHook[];
  readonly access: Pick<Access, "ruleOf" | "everywhere">;
  readonly data: Pick<RecordStore, "attempt" | "at" | "missing">;
  /** Whoever asks, with the roles of now in the workspace of `at`. */
  readonly principalsOf: (at: At, asker: Asker) => Promise<readonly Principal[]>;
  /** A new one for each call. `plugin` is the owner of the action: the key of a plugin, or "app". */
  readonly contextOf: (plugin: string, run: PluginRun) => PluginContext;
  readonly report: (entry: ActionReport) => void;
  /** For tests, like `newIds`. Without it, the clock of the computer. */
  readonly now?: () => Date;
  /** Called once for each request, when it comes in. What it gives makes every ID of this request. */
  readonly newIds?: (workspaceId: string) => () => string;
}

export function makeRunner(
  options: RunnerOptions,
):
  | { readonly ok: true; readonly runner: Runner; readonly resting: readonly RestingHook[] }
  | { readonly ok: false; readonly problems: readonly HookProblem[] } {
  const { actions, run, hooks } = options;
  const lost = actions.catalog.find(({ name, source }) => source === "code" && !run.has(name));
  if (lost !== undefined) {
    throw new TypeError(`The function of ${safeText(lost.name)} is missing.`);
  }
  const ordered = orderHooks(options);
  if (!ordered.ok) {
    return ordered;
  }
  const { resting } = ordered.hooks;
  if (hooks.length > resting.length) {
    const running = hooks.filter(({ hook }) => !resting.some(({ id }) => id === (hook as HookDefinition).id));
    return { ok: false, problems: running.map(({ owner }) => noHook(owner)) };
  }
  const world = {
    ...options,
    run: new Map(run),
    byName: new Map(actions.catalog.map((action) => [action.name, action])),
    checkOutput: outputChecker(actions.catalog),
  };
  return {
    ok: true,
    resting,
    runner: Object.freeze<Runner>({
      runAction: (request) => runAction(world, request),
      dryRun: (request) => dryRun(world, request),
    }),
  };
}

/** A hook can be there to refuse something, so no action may run without it. */
const noHook = (owner: string): HookProblem => ({
  code: "action.invalid_hook",
  message: `${safeText(owner)} has a hook, and the framework cannot run one yet.`,
  where: [`${safeText(owner)}: hooks`],
  fix: "take the hook out until it can.",
});
