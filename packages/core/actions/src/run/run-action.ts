// The path of a request (RFC 23 rule 7). The first step that fails is the answer.
import { randomUUIDv7 } from "node:crypto";
import type { Principal } from "@unpublished/access";
import type { CatalogAction, Checked, Json, ReadAccess, Refusal } from "@unpublished/contracts";
import type { Attempt, NamedRecord } from "@unpublished/data";
import { hashOf, plainForm } from "@unpublished/schema";
import { isOfCore } from "../core-actions.ts";
import { howItFailed } from "../risk.ts";
import {
  type ActionAnswer,
  type ActionFailure,
  cutFor,
  failure,
  failureOfDatabase,
  notAvailable,
  refused,
} from "./answer.ts";
import { Hidden, loadNamed, missingFrom, namesIn, readBy } from "./names.ts";
import { type ActionRequest, type Call, Ended, failed, outputOf, perform, type World, within } from "./perform.ts";

/** For steps 5 to 11, all tries together (rule 10). */
const mostMs = 5_000;

/** Nobody can change it while the action runs. The input is copied when it is checked. */
const ownCopy = <R extends Omit<ActionRequest, "key">>(given: R): R => ({
  ...given,
  asker: structuredClone(given.asker),
});

export async function runAction(world: World, given: ActionRequest): Promise<ActionAnswer> {
  const request = ownCopy(given);
  const makeId = world.newIds?.(request.workspaceId) ?? (() => randomUUIDv7());
  const action = find(world, request.action);
  if (action === undefined) {
    return failure("action.unknown");
  }
  let time: AbortSignal | undefined;
  try {
    const { asking, values, seen } = await checkedFor(world, request, action);
    const signal = AbortSignal.timeout(mostMs);
    time = signal;
    const later = request.key === undefined ? notBuilt(action, values) : notAvailable("a request with a key");
    const names = namesIn(action, values);
    const missing = (records: readonly NamedRecord[]) =>
      within(signal, () => missingFrom(world.data, request.workspaceId, names, records));
    const refusal = later ?? (await missing(readBy(names, action, asking))) ?? tooRisky(world, request, action, values);
    if (refusal !== undefined) {
      return refusal;
    }
    const tryOnce = tries({ world, request, action, values, seen, names, makeId }, signal);
    const answer = world.data.attempt(request.workspaceId, tryOnce, signal);
    return await answer.catch(async (error: unknown) => {
      if (error instanceof Hidden) {
        return (await missing(error.records)) ?? failure("data.not_found"); // `load` does not say which one it was.
      }
      throw error;
    });
  } catch (error) {
    if (time?.aborted && error === time.reason) {
      return failure("action.too_slow"); // `data` throws this reason too.
    }
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/** Refuses, but first says what is wrong with the request, like `runAction`. */
export async function dryRun(world: World, given: Omit<ActionRequest, "key">): Promise<ActionFailure> {
  const request = ownCopy(given);
  const action = find(world, request.action);
  if (action === undefined) {
    return failure("action.unknown");
  }
  try {
    await checkedFor(world, request, action);
    return notAvailable("a dry run");
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/** Steps 2 and 3: the right, and then the input. */
async function checkedFor(world: World, request: ActionRequest, action: CatalogAction) {
  const asking = await world.data.at(request.workspaceId, (at) => world.principalsOf(at, request.asker));
  if (!mayAsk(world, asking, action)) {
    throw new Ended(failure("access.denied"));
  }
  const checked = world.actions.checkInput(action.name, request.input);
  if (!checked.ok) {
    throw new Ended(failure("input.invalid", checked.code === "input.invalid" ? wrongIn(checked) : {}));
  }
  return { asking, values: checked.values, seen: checked.seen };
}

type InvalidInput = Extract<Refusal, { readonly code: "input.invalid" }>;

/** What the caller hears of their input (RFC 37 rule 16). The check wrote these texts, and no value is in them. */
const wrongIn = ({ faults, more }: InvalidInput): Pick<ActionFailure, "fields" | "faults" | "more"> => ({
  fields: [...new Set(faults.flatMap(({ field }) => field ?? []))],
  faults: faults.map(({ field = "", message }) => ({ field, expected: message.replace(/^Expected: (.*)\.$/su, "$1") })),
  ...(more ? { more } : {}),
});

/**
 * Deleting, restoring and the actions of the framework do not exist yet (rule 49), nor does the workspace that global
 * collections stand in.
 */
function find({ byName }: World, name: string): CatalogAction | undefined {
  const action = byName.get(name);
  const isOfLater = action?.source === "collection" && action.deletes.length + action.restores.length > 0;
  return action === undefined || isOfLater || isOfCore(action) || action.systemWorkspaceOnly ? undefined : action;
}

const mayAsk = ({ access }: World, asking: readonly Principal[], { name }: CatalogAction): boolean =>
  !access.ruleOf(asking, name).never;

/** Without these, code would run for a record that the caller may not see, or tell what they may not know. */
function notBuilt(action: CatalogAction, values: Checked["values"]): ActionFailure | undefined {
  if (action.source === "code" && action.target !== undefined) {
    return notAvailable("an action on a record"); // Nothing tests the conditions of its right on that record yet.
  }
  const file = Object.entries(action.input).find(
    ([name, { type }]) => type === "file" && (values[name] ?? null) !== null,
  );
  if (file !== undefined) {
    return notAvailable(`a file, in the field ${file[0]}`);
  }
  return undefined;
}

/** Step 7, with rule 44. */
function tooRisky(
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

/**
 * The function for each try. Time and IDs are the same in all of them (rule 27), and so is the input: each gets a copy of
 * its own, because code may change it.
 */
function tries({ makeId, names, ...call }: Call, signal: AbortSignal): (attempt: Attempt) => Promise<ActionAnswer> {
  const { world, request, action } = call;
  const { asker, cause } = request;
  const [id, now] = [makeId(), (world.now?.() ?? new Date()).toISOString()];
  const ids: string[] = [];
  const caller = `${asker.kind}:${hashOf(plainForm(asker as unknown as Json)).replace("sha256:", "")}`;
  const member = "member" in asker ? { member: asker.member } : {};
  return async (attempt) => {
    let next = 0;
    const newId = (): string => {
      const own = ids[next] ?? makeId();
      ids[next] = own;
      next += 1;
      return own;
    };
    const asking = await world.principalsOf(attempt.at, asker);
    if (!mayAsk(world, asking, action)) {
      throw new Ended(failure("access.denied"));
    }
    const save = attempt.begin({ id, now, newId, action: action.name, cause, caller, ...member });
    await loadNamed(save, readBy(names, action, asking));
    const bearers: readonly Principal[] =
      action.runsAs === undefined ? asking : [{ kind: "system", roles: [action.runsAs] }];
    const asked = action.source === "code" ? {} : ({ asked: true } as const);
    const part = save.part({ name: action.name, by: asker, ...asked }, bearers);
    const checked = await perform({ ...call, values: structuredClone(call.values) }, part, {
      bearers,
      now,
      newId,
      signal,
    });
    const output = outputOf(world, action, checked);
    if (!part.repeated) {
      await save.end([]);
    }
    // Always with the rights of who asks: the role of `runsAs` may know more.
    const read: ReadAccess = (name) => save.part({ name: action.name, by: asker }, asking).data(name);
    const cut = await cutFor(action, { given: call.values, output }, { changes: save.changed(asking), read });
    return { ok: true, ...cut, repeated: part.repeated };
  };
}

/** Something around the action failed. The report has the code of the database. */
function outside(world: World, action: CatalogAction, error: unknown): ActionFailure {
  const known = failureOfDatabase(error);
  if (known === undefined) {
    return failed(world, action, error);
  }
  world.report({ action: action.name, error });
  return known;
}
