// Makes what runs the actions of an app (RFC 23).
import type { Access, Asker, Principal } from "@unpublished/access";
import {
  type ActionDefinition,
  type Actions,
  type AppServices,
  type DataAccess,
  type PluginContext,
  type Rounds,
  safeText,
} from "@unpublished/contracts";
import type { At, ChangeRole, RecordStore } from "@unpublished/data";
import type { Model } from "@unpublished/schema";
import { splitName } from "../catalog/catalog.ts";
import { isOfCore } from "../core-actions.ts";
import { type ActionAnswer, type ActionFailure, outputChecker } from "./answer.ts";
import { type Beforehand, reasonOf } from "./beforehand.ts";
import type { Follows } from "./follow.ts";
import { checkHooks, type HookProblem, type HookRounds, type RestingHook } from "./hook-order.ts";
import { type JobStarts, type StartingJob, startsOf } from "./job-starts.ts";
import { type JobInputs, jobFinder, jobInputChecker } from "./later.ts";
import type { ActionRequest, RouteFunction } from "./perform.ts";
import type { GivenHook } from "./read-hook.ts";
import { dryRun, refusalFor, runAction, savedFor } from "./run-action.ts";
import type { TokenActions } from "./token-actions.ts";

/** For whom and where the code of a plugin runs. */
export interface PluginRun {
  readonly workspaceId: string;
  readonly bearers: readonly Principal[];
  readonly data: DataAccess;
}

export type FailureCode = "action.failed" | "action.undeclared" | "action.too_deep" | "action.hook_failed";
/** Nobody may write `error` anywhere without looking for secrets first (RFC 11 rules 41 to 47): code made its text. */
export interface ActionReport {
  readonly action: string;
  readonly hook?: string;
  /** The one that the caller got. */
  readonly request?: string;
  /** What became of the action. Absent: only the error is known, such as one that came after the end of the action. */
  readonly code?: FailureCode | "action.hook_skipped";
  readonly error: unknown;
  /** What the framework itself knows of the cause, without any value of the request. `what` follows the name of the action. */
  readonly known?: { readonly what: string; readonly fix: string; readonly job?: string; readonly field?: string };
}

/** Whose code runs in it: a try of the action, or a hook of it. */
export interface OwnContext {
  readonly action: string;
  readonly hook?: string;
}

export interface Runner {
  runAction(request: ActionRequest, before?: Beforehand): Promise<ActionAnswer>;
  /** Runs the action of a route with the function of that route. */
  runRoute(request: ActionRequest, run: RouteFunction, before?: Beforehand): Promise<ActionAnswer>;
  /** Why whoever asks may not run this action, before anybody reads what they sent. */
  refusalFor(request: Omit<ActionRequest, "input" | "key">, before?: Beforehand): Promise<ActionFailure | undefined>;
  /** The answer that an earlier request for this route saved with the same key, without running anything. */
  savedFor(request: ActionRequest, before?: Beforehand): Promise<ActionAnswer | undefined>;
  dryRun(request: Omit<ActionRequest, "key">): Promise<ActionFailure>;
  /** For one try of a job that changes no record: what it starts is saved together with its end. */
  startsOf(job: StartingJob): JobStarts;
  /** How each hook rounds, by its ID. How an action does it stands in the catalog. */
  readonly hookRounds: readonly HookRounds[];
  /** The same for each service, and for each route that is no action. */
  readonly rounds: readonly CodeRounds[];
}

/** How a piece of code rounds that is no action and no hook. */
export interface CodeRounds {
  readonly kind: "route" | "service";
  readonly owner: string;
  /** Of a route its method and address. */
  readonly name: string;
  readonly rounds: Rounds;
}

/** What the actions `core.role.give` and `core.role.take` need. */
export interface RoleActions {
  /** Says no to whatever RFC 38 rules 14 to 16 forbid. `actions` tests only who asks, and how. */
  readonly change: ChangeRole;
  /** `core.owner`, or a role of the app. Not `public`, and not that of a plugin (RFC 38 rule 2). */
  readonly isKnown: (role: string) => boolean;
}

export interface RunnerOptions {
  readonly actions: Actions;
  /** The one from which `actions` was made. */
  readonly model: Model;
  /** The keys of all enabled plugins. */
  readonly plugins: readonly string[];
  /** The function of each action from code, by its name. */
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>;
  /** The names of those that belong to a route. They have no function here: it comes with the request. */
  readonly byRoute?: ReadonlySet<string>;
  readonly hooks: readonly GivenHook[];
  /** What the runner shows of the code that it does not run itself. */
  readonly rounds?: readonly CodeRounds[];
  /** Those that an action can enqueue. */
  readonly jobs?: JobInputs;
  /** What of the app follows an event. */
  readonly follows?: Follows;
  /** Called when a change was saved with a job that is due at once. */
  readonly onJobDue?: () => void;
  /** What `ctx.use` finds. Without it, the app has no services. */
  readonly services?: AppServices;
  readonly access: Pick<Access, "ruleOf" | "everywhere" | "hasRight">;
  readonly data: Pick<RecordStore, "answerOf" | "attempt" | "at" | "missing" | "read">;
  /** Whoever asks, with the roles of now in the workspace of `at`. */
  readonly principalsOf: (at: At, asker: Asker) => Promise<readonly Principal[]>;
  /** A new one for each call. `plugin` is the owner of the action: the key of a plugin, or "app". */
  readonly contextOf: (plugin: string, run: PluginRun) => PluginContext;
  /** Without it, nobody can give or take a role: `action.unknown`. */
  readonly roles?: RoleActions;
  /** What is not here stays closed: `action.unknown`. */
  readonly tokens?: TokenActions;
  readonly report: (entry: ActionReport) => void;
  /**
   * Runs code in a context of its own. `isClean` says whether every promise that was rejected in it so far is handled.
   * Without it, nobody knows of them.
   */
  readonly inOwnContext?: <T>(names: OwnContext, run: (isClean: () => boolean) => T) => T;
  /**
   * The number that all entries of the log have for the request that runs now, so that they are found together with its jobs.
   * Without it, or outside of a request, the runner makes one.
   */
  readonly requestNumber?: () => string | undefined;
  /** Called for each question of code to `data`, and for each change of it. */
  readonly asksData?: () => void;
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
  const { actions, model, run, byRoute, jobs = new Map() } = options;
  const lost = actions.catalog.find(
    (action) => action.source === "code" && !isOfCore(action) && !run.has(action.name) && !byRoute?.has(action.name),
  );
  if (lost !== undefined) {
    throw new TypeError(`The function of ${safeText(lost.name)} is missing.`);
  }
  const checked = checkHooks(options);
  if (!checked.ok) {
    return checked;
  }
  const steps = Map.groupBy(
    actions.catalog.filter(({ source }) => source === "transition").map(({ name }) => splitName(name)),
    ({ collection }) => collection,
  );
  const world = {
    ...options,
    run: new Map(run),
    byName: new Map(actions.catalog.map((action) => [action.name, action])),
    checkJob: jobInputChecker(jobs),
    findJob: jobFinder(jobs),
    checkOutput: outputChecker(actions.catalog),
    before: (action: string) => checked.hooks.of("before", action),
    collections: [...model.core, ...model.collections].map(({ name }) => name).sort(),
    stepsOf: (collection: string) => (steps.get(collection) ?? []).map(({ own }) => own),
  };
  return {
    ok: true,
    resting: checked.resting,
    runner: Object.freeze<Runner>({
      runAction: (request, before) => runAction(world, withSecretApart(request), { before }).catch(reasonOf),
      runRoute: (request, ofRoute, before) =>
        runAction(world, withSecretApart(request), { ofRoute, before }).catch(reasonOf),
      refusalFor: (request, before) => refusalFor(world, withSecretApart(request), before).catch(reasonOf),
      savedFor: (request, before) => savedFor(world, withSecretApart(request), before).catch(reasonOf),
      dryRun: (request) => dryRun(world, withSecretApart(request)),
      startsOf: (job) => startsOf(world, job),
      hookRounds: checked.hooks.rounds,
      rounds: options.rounds ?? [],
    }),
  };
}

/** So the asker is the same whichever secret of a token came. Otherwise a repeat with the new one would run a second time. */
function withSecretApart<Request extends Pick<ActionRequest, "asker">>(
  request: Request,
): Request & Pick<ActionRequest, "secret"> {
  if (request.asker.kind !== "token") {
    return request;
  }
  const { secret, ...asker } = request.asker;
  return { ...request, asker, ...(secret !== undefined && { secret }) };
}
