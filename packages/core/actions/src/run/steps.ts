// The steps before the code of an action, also of one that another action calls (RFC 23 rules 7 and 32).
import type { Principal } from "@unpublished/access";
import type { CatalogAction, Checked } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { isOfCore } from "../core-actions.ts";
import { howItFailed } from "../risk.ts";
import { type ActionFailure, failure, notAvailable, refused } from "./answer.ts";
import { type ActionRequest, Ended, type World } from "./perform.ts";

/**
 * Deleting, restoring and the actions of the framework do not exist yet (rule 49), nor does the workspace that global
 * collections stand in.
 */
export function find({ byName, byRoute }: World, name: string): CatalogAction | undefined {
  const action = byName.get(name);
  // That of a route runs at its address alone, so for everybody else it is not there.
  const isOfRoute = byRoute?.has(name) === true;
  const isOfLater = action?.source === "collection" && action.deletes.length + action.restores.length > 0;
  return action === undefined || isOfRoute || isOfLater || isOfCore(action) || action.systemWorkspaceOnly
    ? undefined
    : action;
}

/** Only for the request itself: no `ctx.run` and no hook gets here (RFC 50 rule 13). */
export function findOfMember({ byName }: World, name: string): CatalogAction | undefined {
  const action = byName.get(name);
  return action !== undefined && isOfCore(action) && action.source === "collection" ? action : undefined;
}

export const mayAsk = ({ access }: World, asking: readonly Principal[], { name }: CatalogAction): boolean =>
  !access.ruleOf(asking, name).never;

export function endIf(refusal: ActionFailure | undefined): void {
  if (refusal !== undefined) {
    throw new Ended(refusal);
  }
}

/** What whoever asks may not do. The role of `runsAs` has no part in it, so they hear why. */
export function refusedIn(error: unknown): never {
  if (error instanceof DataError && (error.code === "access.denied" || error.code === "access.restricted")) {
    throw new Ended(refused(error.code, error.message));
  }
  throw error;
}

/**
 * The same at the end of the action (step 11). Where a role or a called action had a part in it, they hear no more than
 * for a failure of that part.
 */
export function refusedAtEnd(error: unknown, action: CatalogAction): never {
  const isOwn = action.runsAs === undefined && action.calls.length === 0;
  const isRefusal = error instanceof DataError && ["access.denied", "access.restricted"].includes(error.code);
  if (isRefusal && !isOwn) {
    throw new Ended(refused(error.code, "A part of the action was refused.", { action: action.name }));
  }
  if (error instanceof DataError && error.code === "data.not_found") {
    throw new Ended(failure("data.not_found")); // The record of an event is hidden from whoever emitted it, or is not there.
  }
  return refusedIn(error);
}

/** Without these, code would run for a record that the caller may not see, or tell what they may not know. */
export function notBuilt(action: CatalogAction, values: Checked["values"]): ActionFailure | undefined {
  const file = Object.entries(action.input).find(
    ([name, { type }]) => type === "file" && (values[name] ?? null) !== null,
  );
  if (file !== undefined) {
    return notAvailable(`a file, in the field ${file[0]}`);
  }
  return undefined;
}

/** Step 7, with rule 44. */
export function tooRisky(
  world: World,
  { asker, cause }: ActionRequest,
  { name }: CatalogAction,
  values: Checked["values"],
): ActionFailure | undefined {
  if (asker.kind === "agent") {
    return notApproved("An agent cannot change anything yet. Its person can do it.");
  }
  const risk = world.actions.riskOf(name, values);
  if (!risk.ok || risk.failed) {
    world.report({
      action: name,
      error: new Error(`The function for the risk of ${name} ${howItFailed(risk)}, so nobody may do this.`),
    });
  }
  if (!risk.ok || risk.level === "forbidden") {
    return failure("action.forbidden");
  }
  return cause === "command" && risk.level === "risky"
    ? notApproved("This is too risky for the command line. Do it in the app.")
    : undefined;
}

const notApproved = (message: string): ActionFailure => refused("approval.not_available", message);
