// Makes what runs the actions of an app (RFC 23).
import type { Access, Asker, Principal } from "@unpublished/access";
import {
  type ActionDefinition,
  type Actions,
  type DataAccess,
  type PluginContext,
  safeText,
} from "@unpublished/contracts";
import type { At, RecordStore } from "@unpublished/data";
import { type ActionAnswer, type ActionFailure, outputChecker } from "./answer.ts";
import { type ActionRequest, dryRun, runAction } from "./run-action.ts";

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

export interface HookProblem {
  readonly code: "action.invalid_hook";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}

export interface Runner {
  runAction(request: ActionRequest): Promise<ActionAnswer>;
  dryRun(request: Omit<ActionRequest, "key">): Promise<ActionFailure>;
}

export interface RunnerOptions {
  readonly actions: Actions;
  /** The function of each action from code, by its name. */
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>;
  readonly hooks: readonly { readonly owner: string; readonly hook: unknown }[];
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
): { readonly ok: true; readonly runner: Runner } | { readonly ok: false; readonly problems: readonly HookProblem[] } {
  const { actions, run, hooks } = options;
  const lost = actions.catalog.find(({ name, source }) => source === "code" && !run.has(name));
  if (lost !== undefined) {
    throw new TypeError(`The function of ${safeText(lost.name)} is missing.`);
  }
  if (hooks.length > 0) {
    return { ok: false, problems: hooks.map(({ owner }) => noHook(owner)) };
  }
  const world = {
    ...options,
    run: new Map(run),
    byName: new Map(actions.catalog.map((action) => [action.name, action])),
    checkOutput: outputChecker(actions.catalog),
  };
  return {
    ok: true,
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
