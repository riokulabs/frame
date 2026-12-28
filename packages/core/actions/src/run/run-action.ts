// The path of a request (RFC 23 rule 7). The first step that fails is the answer.
import { randomUUIDv7 } from "node:crypto";
import type { Principal } from "@unpublished/access";
import type { CatalogAction, Refusal } from "@unpublished/contracts";
import type { Attempt, NamedRecord } from "@unpublished/data";
import { isOfCore } from "../core-actions.ts";
import { type ActionAnswer, type ActionFailure, failure, failureOfDatabase, notAvailable } from "./answer.ts";
import { type Beforehand, beforehandOf, CallerLeft } from "./beforehand.ts";
import { failedToReach, type Input, runBefore } from "./hooks.ts";
import { fromTrash, Hidden, missingFrom, type Name, namesIn, readBy } from "./names.ts";
import {
  type ActionRequest,
  Ended,
  failed,
  HiddenFromJob,
  JobLost,
  type RouteFunction,
  type World,
  within,
} from "./perform.ts";
import { onlyOnce, repeatOf, savedAnswer, type Taken, wrongKey } from "./repeat-key.ts";
import { findOfRole, noSuchRole, notInPerson, notProven } from "./role-actions.ts";
import { endIf, find, findOfMember, notBuilt, tooRisky } from "./steps.ts";
import { checkScope, findOfToken, missingScope, tokenKeyBefore, withoutVersion } from "./token-actions.ts";
import { mayReach, type Ready, type Tries, tries } from "./tries.ts";
import { makeWatch } from "./watch.ts";

/** For steps 5 to 11, all tries together (rule 10). */
const mostMs = 5_000;

/** Those of the framework too, which no code can call. */
const findAsked = (world: World, name: string) =>
  find(world, name) ?? findOfMember(world, name) ?? findOfRole(world, name) ?? findOfToken(world, name);

/** Nobody can change it while the action runs. The input is copied when it is checked. */
const ownCopy = <R extends Omit<ActionRequest, "key">>(given: R): R => ({
  ...given,
  asker: structuredClone(given.asker),
});

interface Asked {
  /** Only if a route asks, and then for the action of that route. */
  readonly ofRoute?: RouteFunction | undefined;
  readonly before?: Beforehand | undefined;
}

export async function runAction(
  world: World,
  given: ActionRequest,
  { ofRoute, before }: Asked = {},
): Promise<ActionAnswer> {
  const request = ownCopy(given);
  checkScope(request);
  const invalid = wrongKey(request);
  if (invalid !== undefined) {
    return invalid;
  }
  const action = ofRoute === undefined ? findAsked(world, request.action) : actionOfRoute(world, request.action);
  if (action === undefined) {
    return failure("action.unknown");
  }
  const makeId = world.newIds?.(request.workspaceId) ?? (() => randomUUIDv7());
  const early = before ?? beforehandOf(world, request);
  try {
    if (isAlone(world, request, action, ofRoute)) {
      const answer = await runInOne({ world, request, action, early, makeId, watch: makeWatch(world) });
      if (answer !== undefined) {
        return answer;
      }
    }
    const { asking, ...checked } = await checkedFor(world, request, action, early);
    const now = (world.now?.() ?? new Date()).toISOString();
    const repeat = repeatOf(request, checked, now);
    const call = { world, request, action, early, seen: checked.seen, makeId, now, watch: makeWatch(world) };
    const run = () => runOnce({ ...call, ...(ofRoute && { ofRoute }), ...(repeat && { repeat }) }, asking, checked);
    const asked = { values: checked.values, request, action, asking, isOfRoute: ofRoute !== undefined };
    return await onlyOnce(run, repeat && savedAnswer(world, asked, repeat, early));
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/** Whether nothing of it needs the database beside the transaction that saves it (rule 57). */
const isAlone = (world: World, { cause, job }: ActionRequest, action: CatalogAction, ofRoute?: RouteFunction) =>
  ofRoute === undefined &&
  cause !== "job" &&
  job === undefined &&
  !isOfCore(action) &&
  world.before(action.name).length === 0;

const tooSlow = failure("action.too_slow");
type Begun = Pick<Ready, "world" | "request" | "action" | "early" | "makeId" | "watch">;

/** Works for 5 seconds at most, and says what ended it. */
async function inTime<T>(
  { world, action }: Pick<Ready, "world" | "action">,
  work: (signal: AbortSignal, waits: Ready["waits"]) => Promise<T>,
): Promise<T | ActionFailure> {
  const signal = AbortSignal.timeout(mostMs);
  // It stays so from one try to the next, until the action has the thing: a try can end because it waited too long.
  let isWaiting = false;
  const waits = (is: boolean) => {
    isWaiting = is;
  };
  try {
    return await work(signal, waits);
  } catch (error) {
    const isOver = signal.aborted && error === signal.reason; // `data` throws this reason too.
    const answer = error instanceof Ended ? error.answer : isOver ? tooSlow : outside(world, action, error);
    // The action is not slow: many want the same thing at once, and the next try may find it free or taken at once.
    return isWaiting && answer.code === tooSlow.code ? failure("system.busy") : answer;
  }
}

/** Steps 5 to 11, for an action that asks before it begins. */
const runOnce = (
  call: Omit<Ready, "values" | "names" | "brought" | "tokenKey" | "waits" | "dueJobs">,
  asking: readonly Principal[],
  checked: Input,
): Promise<ActionAnswer | Taken> =>
  inTime(call, async (signal, waits) => {
    const { world, action } = call;
    const prepared = await prepare(call, asking, checked, signal);
    // Here the request holds no connection: its reading has ended, and no transaction has begun.
    const tokenKey = await within(signal, () => tokenKeyBefore(world, action));
    const ready = { ...call, ...prepared, tokenKey, waits, dueJobs: { count: 0 } };
    const { whole } = tries(ready, signal);
    return saved(
      ready,
      signal,
      () => ready,
      (attempt) => call.watch.attempt(action, (look) => whole(attempt, look)),
    );
  });

/** What the first try finds out about the request. No later one asks for it again. */
interface FirstTry {
  readonly ready: Ready;
  readonly checked: Tries["checked"];
  /** What refuses it because of its risk. The function of the action runs once, and what is wrong with it is reported once. */
  readonly risk: () => ActionFailure | undefined;
  isSafe: boolean;
}

/**
 * Steps 2 to 11, all in the transaction that saves the action. Nothing comes back if the database takes no changes: then the way
 * of the other actions says what is wrong with the request, if anything is.
 */
async function runInOne(begun: Begun): Promise<ActionAnswer | undefined> {
  const { world, request, action, early, watch } = begun;
  const { workspaceId, asker } = request;
  refuseUnasked(request, action);
  // What was asked before there was an action is over, so the request holds one connection at most.
  await early.end();
  let first: FirstTry | undefined;
  let asking: readonly Principal[] = [];
  const readRoles = async (attempt: Attempt) => {
    asking = await world.principalsOf(attempt.at, asker);
    attempt.lastTime?.remember(asker, asking);
    refuseWithoutRight(world, request, action, asking);
  };
  const answer = await inTime(begun, (signal, waits) => {
    const oneTry = async (attempt: Attempt) => {
      const known = await lockedAsGuessed(begun, attempt, () => {
        first ??= firstOf(begun, signal, waits);
        return first;
      });
      if (known !== undefined && first !== undefined) {
        asking = known;
        const { checked } = first;
        return watch.attempt(action, (look) => checked(attempt, look, known));
      }
      await readRoles(attempt);
      first ??= firstOf(begun, signal, waits);
      const { ready, checked } = first;
      const { names, now, repeat, values } = ready;
      if (repeat !== undefined) {
        const claimed = await attempt.claimKey(repeat.key, repeat.inputHash);
        if (claimed !== "new") {
          return claimed;
        }
        await readRoles(attempt); // Waiting for the key can take 2 seconds.
      }
      const asked = fromTrash(readBy(names, action, asking), names, action, now);
      const missing = (_: string, records: readonly NamedRecord[]) => within(signal, () => attempt.missing(records));
      endIf(notBuilt(action, values) ?? (await missingFrom({ missing }, workspaceId, names, asked)));
      if (!first.isSafe) {
        endIf(first.risk());
        first.isSafe = true;
        await early.end(); // It fails if the caller has left, and nothing is locked yet.
      }
      return watch.attempt(action, (look) => checked(attempt, look, asking));
    };
    return saved(begun, signal, () => first?.ready, oneTry).catch((error: unknown) => {
      if (error instanceof Error && "takesNoChanges" in error) {
        return undefined;
      }
      throw error;
    });
  });
  if (answer === undefined) {
    return undefined;
  }
  const { repeat, values = {} } = first?.ready ?? {};
  const earlier = repeat && savedAnswer(world, { values, request, action, asking, isOfRoute: false }, repeat, early);
  return onlyOnce(async () => answer, earlier, { isClaimed: true });
}

/**
 * The first statement of the transaction locks the one record that the action changes, and says who asks: their roles, if they are those
 * of last time. Nothing is refused here: if anything would be, for them or for their input, whoever asks is looked up first, as ever.
 */
async function lockedAsGuessed(
  { world, request, action, early }: Begun,
  attempt: Attempt,
  firstTry: () => FirstTry,
): Promise<readonly Principal[] | undefined> {
  const { lastTime } = attempt;
  const roles = lastTime?.roles(request.asker);
  if (lastTime === undefined || roles === undefined || request.key !== undefined) {
    return undefined;
  }
  const found = unlessRefused(() => {
    refuseWithoutRight(world, request, action, roles);
    const first = firstTry();
    const { values, names, now, seen } = first.ready;
    if (names.length !== 1 || notBuilt(action, values) !== undefined) {
      return undefined;
    }
    endIf(first.risk());
    const [record] = fromTrash(readBy(names, action, roles), names, action, now);
    // Code never compares the version, so it waits for its target.
    const isSeen = seen !== undefined && action.source !== "code" && names[0]?.field === action.target;
    return record && { first, named: { ...record, ...(isSeen && { seen }) } };
  });
  if (found === undefined) {
    return undefined;
  }
  found.first.isSafe = true;
  await early.end(); // It fails if the caller has left, and nothing is locked yet.
  return (await lastTime.lock(request.asker, action.name, found.named)) ? roles : undefined;
}

function unlessRefused<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch (error) {
    if (error instanceof Ended) {
      return undefined;
    }
    throw error;
  }
}

function firstOf(begun: Begun, signal: AbortSignal, waits: Ready["waits"]): FirstTry {
  const { world, request, action } = begun;
  const { values, seen } = checkedInput(world, request, action);
  const now = (world.now?.() ?? new Date()).toISOString();
  const repeat = repeatOf(request, { values, seen }, now);
  const ready: Ready = {
    ...{ ...begun, values, seen, now, waits, names: namesIn(action, values), brought: [], tokenKey: undefined },
    ...{ dueJobs: { count: 0 }, ...(repeat && { repeat }) },
  };
  let known: { readonly refusal: ActionFailure | undefined } | undefined;
  const risk = () => {
    known ??= { refusal: tooRisky(world, request, action, values) };
    return known.refusal;
  };
  return { ready, checked: tries(ready, signal).checked, risk, isSafe: false };
}

/** Every try, until one is saved. */
async function saved<T>(
  { world, request }: Pick<Ready, "world" | "request">,
  signal: AbortSignal,
  readyOf: () => Ready | undefined,
  oneTry: (attempt: Attempt) => Promise<T>,
): Promise<T | ActionFailure> {
  const ended = await world.data.attempt(request.workspaceId, oneTry, signal).catch(async (error: unknown) => {
    const ready = readyOf();
    if (error instanceof Hidden && ready !== undefined) {
      return within(signal, () => hiddenLater(ready, error));
    }
    throw error;
  });
  if ((readyOf()?.dueJobs.count ?? 0) > 0) {
    world.onJobDue?.(); // If it was not saved after all, the worker only looks in vain.
  }
  return ended;
}

/** Steps 5 to 7. */
async function prepare(
  {
    world,
    request,
    action,
    now,
    watch,
    early,
  }: Pick<Ready, "world" | "request" | "action" | "now" | "watch" | "early">,
  asking: readonly Principal[],
  checked: Input,
  signal: AbortSignal,
): Promise<Pick<Ready, "values" | "names" | "brought">> {
  const { workspaceId } = request;
  const sent = namesIn(action, checked.values);
  const asked = fromTrash(readBy(sent, action, asking), sent, action, now);
  const missing = () => missingFrom(early, workspaceId, sent, asked).finally(() => early.end());
  const refusal = notBuilt(action, checked.values) ?? (await within(signal, missing));
  if (refusal !== undefined) {
    throw new Ended(refusal);
  }
  const { values, brought } = await runBefore(
    {
      ...{ world, request, action, asking, now, signal, watch },
      readAs: (bearers) => world.data.read(workspaceId, bearers, request.asker),
      isMissing: (records) => within(signal, async () => (await world.data.missing(workspaceId, records)).length > 0),
    },
    checked,
  );
  const risk = notBuilt(action, values) ?? tooRisky(world, request, action, values);
  if (risk !== undefined) {
    throw new Ended(risk);
  }
  const isBrought = ({ place }: Name) => brought.some(({ name }) => name.place === place);
  return { values, brought, names: namesIn(action, values).filter((name) => !isBrought(name)) };
}

/** `load` does not say which one it was. Those of the caller stand first. */
async function hiddenLater({ world, request, action, names, brought }: Ready, { records }: Hidden) {
  const { workspaceId } = request;
  const [sent, others] = [records.slice(0, names.length), records.slice(names.length)];
  const refusal = await missingFrom(world.data, workspaceId, names, sent);
  if (refusal !== undefined || others.length === 0) {
    return refusal ?? failure("data.not_found");
  }
  const [first] = await world.data.missing(workspaceId, others);
  const gone = brought[first ?? -1];
  return gone === undefined ? failure("data.not_found") : failedToReach(world, action, gone);
}

/** Refuses, but first says what is wrong with the request, like `runAction`. */
export async function dryRun(world: World, given: Omit<ActionRequest, "key">): Promise<ActionFailure> {
  const request = ownCopy(given);
  checkScope(request);
  const action = findAsked(world, request.action);
  if (action === undefined) {
    return failure("action.unknown");
  }
  try {
    await checkedFor(world, request, action, beforehandOf(world, request));
    return notAvailable("a dry run");
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/** The right to the action of a route. Its body is read only after that. */
export async function refusalFor(
  world: World,
  given: Omit<ActionRequest, "input" | "key">,
  before?: Beforehand,
): Promise<ActionFailure | undefined> {
  const request = ownCopy({ ...given, input: undefined });
  const action = actionOfRoute(world, request.action);
  if (action === undefined) {
    return failure("action.unknown");
  }
  try {
    await askingFor(world, request, action, before ?? beforehandOf(world, request));
    return undefined;
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/**
 * What an earlier request with the same key has saved, or that it still runs: steps 1 to 3, and then the key. Nothing runs,
 * and nothing is saved. Nothing comes back if nobody has used the key.
 */
export async function savedFor(
  world: World,
  given: ActionRequest,
  before?: Beforehand,
): Promise<ActionAnswer | undefined> {
  const request = ownCopy(given);
  const action = actionOfRoute(world, request.action);
  if (action === undefined || request.key === undefined || wrongKey(request) !== undefined) {
    return undefined;
  }
  const early = before ?? beforehandOf(world, request);
  try {
    const { asking, ...checked } = await checkedFor(world, request, action, early);
    const repeat = repeatOf(request, checked, (world.now?.() ?? new Date()).toISOString());
    const asked = { values: checked.values, request, action, asking, isOfRoute: true };
    return repeat && (await savedAnswer(world, asked, repeat, early)("waiting"));
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

const actionOfRoute = ({ byRoute, byName }: World, name: string) => (byRoute?.has(name) ? byName.get(name) : undefined);

/** Step 2, as far as the request itself says it. */
const refuseUnasked = (request: ActionRequest, action: CatalogAction) =>
  endIf(notInPerson(action, request) ?? missingScope(request));
const refuseWithoutRight = (
  world: World,
  request: ActionRequest,
  action: CatalogAction,
  asking: readonly Principal[],
) => endIf(mayReach(world, asking, action) ? notProven(action, request) : failure("access.denied"));

/** Step 2: whoever asks, if they have the right. */
async function askingFor(
  world: World,
  request: ActionRequest,
  action: CatalogAction,
  early: Beforehand,
): Promise<readonly Principal[]> {
  refuseUnasked(request, action);
  const asking = await early.principals();
  refuseWithoutRight(world, request, action, asking);
  return asking;
}

/** Step 3. */
function checkedInput(world: World, request: ActionRequest, action: CatalogAction) {
  const checked = world.actions.checkInput(action.name, request.input);
  if (!checked.ok) {
    throw new Ended(failure("input.invalid", checked.code === "input.invalid" ? wrongIn(checked) : {}));
  }
  endIf(noSuchRole(world, action, checked.values) ?? withoutVersion(action, checked.seen));
  return { values: checked.values, seen: checked.seen };
}

/** Steps 2 and 3: the right, and then the input. */
async function checkedFor(world: World, request: ActionRequest, action: CatalogAction, early: Beforehand) {
  const asking = await askingFor(world, request, action, early);
  return { asking, ...checkedInput(world, request, action) };
}

type InvalidInput = Extract<Refusal, { readonly code: "input.invalid" }>;

/** What the caller hears of their input (RFC 37 rule 16). The check wrote these texts, and no value is in them. */
const wrongIn = ({ faults, more }: InvalidInput): Pick<ActionFailure, "fields" | "faults" | "more"> => ({
  fields: [...new Set(faults.flatMap(({ field }) => field ?? []))],
  faults: faults.map(({ field = "", message }) => ({ field, expected: message.replace(/^Expected: (.*)\.$/su, "$1") })),
  ...(more ? { more } : {}),
});

/** Something around the action failed. The report has the code of the database. */
function outside(world: World, action: CatalogAction, error: unknown): ActionFailure {
  if (error instanceof CallerLeft || error instanceof JobLost || error instanceof HiddenFromJob) {
    throw error;
  }
  const known = failureOfDatabase(error);
  if (known === undefined) {
    return failed(world, action, error);
  }
  world.report({ action: action.name, error });
  return known;
}
