// The path of a request (RFC 23 rule 7). The first step that fails is the answer.
import { randomBytes, randomUUIDv7 } from "node:crypto";
import type { Principal } from "@unpublished/access";
import type { CatalogAction, Refusal } from "@unpublished/contracts";
import { type Attempt, type Emitted, type Happened, mostEvents } from "@unpublished/data";
import {
  type ActionAnswer,
  type ActionFailure,
  cutFor,
  deletedTarget,
  failure,
  failureOfDatabase,
  notAvailable,
  sightOf,
} from "./answer.ts";
import { type Beforehand, beforehandOf, CallerLeft } from "./beforehand.ts";
import { chainOf } from "./chain.ts";
import { endOfSave } from "./end-of-save.ts";
import { startFollowing } from "./follow.ts";
import { type Brought, failedToReach, type Input, recordsOf, rememberHooks, runBefore } from "./hooks.ts";
import { enqueuedBy, mostJobs, refuseHidden } from "./later.ts";
import {
  bearersOf,
  fromTrash,
  Hidden,
  loadNamed,
  missingFrom,
  type Name,
  namesIn,
  readBy,
  withTarget,
} from "./names.ts";
import { callerIn } from "./nested.ts";
import {
  type ActionRequest,
  type Call,
  Ended,
  failed,
  HiddenFromJob,
  JobLost,
  outputOf,
  perform,
  type RouteFunction,
  type World,
  within,
} from "./perform.ts";
import { callerOf, keptOf, onlyOnce, type Repeat, repeatOf, savedAnswer, type Taken, wrongKey } from "./repeat-key.ts";
import { changeRole, findOfRole, isOfRole, noSuchRole, notInPerson, notProven } from "./role-actions.ts";
import { endIf, find, findOfMember, mayAsk, notBuilt, refusedIn, tooRisky } from "./steps.ts";
import {
  changeToken,
  checkScope,
  findOfToken,
  isOfToken,
  mayReachToken,
  missingScope,
  tokenKeyBefore,
  withoutVersion,
} from "./token-actions.ts";
import { makeWatch, type Watch } from "./watch.ts";

/** For steps 5 to 11, all tries together (rule 10). */
const mostMs = 5_000;

/** Those of the framework too, which no code can call. */
const findAsked = (world: World, name: string) =>
  find(world, name) ?? findOfMember(world, name) ?? findOfRole(world, name) ?? findOfToken(world, name);
/** The right, or for a token of one's own none. */
const mayReach = (world: World, asking: readonly Principal[], action: CatalogAction) =>
  mayReachToken(action, asking) || mayAsk(world, asking, action);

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

const tooSlow = failure("action.too_slow");

/** Steps 5 to 11. */
async function runOnce(
  call: Omit<Ready, "values" | "names" | "brought" | "tokenKey" | "waits" | "dueJobs">,
  asking: readonly Principal[],
  checked: Input,
): Promise<ActionAnswer | Taken> {
  const { world, request, action } = call;
  const signal = AbortSignal.timeout(mostMs);
  // It stays so from one try to the next, until the action has the thing: a try can end because it waited too long.
  let isWaiting = false;
  const waits = (is: boolean) => {
    isWaiting = is;
  };
  try {
    const prepared = await prepare(call, asking, checked, signal);
    // Here the request holds no connection: its reading has ended, and no transaction has begun.
    const tokenKey = await within(signal, () => tokenKeyBefore(world, action));
    const ready = { ...call, ...prepared, tokenKey, waits, dueJobs: { count: 0 } };
    const oneTry = tries(ready, signal);
    const watched = (attempt: Attempt) => call.watch.attempt(action, (look) => oneTry(attempt, look));
    const answer = world.data.attempt(request.workspaceId, watched, signal);
    const ended = await answer.catch(async (error: unknown) => {
      if (error instanceof Hidden) {
        return within(signal, () => hiddenLater(ready, error));
      }
      throw error;
    });
    if (ready.dueJobs.count > 0) {
      world.onJobDue?.(); // If it was not saved after all, the worker only looks in vain.
    }
    return ended;
  } catch (error) {
    const isOver = signal.aborted && error === signal.reason; // `data` throws this reason too.
    const answer = error instanceof Ended ? error.answer : isOver ? tooSlow : outside(world, action, error);
    // The action is not slow: many want the same thing at once, and the next try may find it free or taken at once.
    return isWaiting && answer.code === tooSlow.code ? failure("system.busy") : answer;
  }
}

/** A call whose hooks ran. `names` are those that the caller sent, and that are still in the input. */
type Ready = Call & {
  readonly brought: readonly Brought[];
  readonly now: string;
  readonly watch: Watch;
  readonly early: Beforehand;
  readonly tokenKey: Uint8Array | undefined;
  /** Hears when the action begins to wait for a thing that others are taking, and when it has it. */
  readonly waits: (isWaiting: boolean) => void;
  /** Of the last try. */
  readonly dueJobs: { count: number };
  /** Only for a request with a repeat key. */
  readonly repeat?: Repeat;
};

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

/** Step 2: whoever asks, if they have the right. */
async function askingFor(
  world: World,
  request: ActionRequest,
  action: CatalogAction,
  early: Beforehand,
): Promise<readonly Principal[]> {
  endIf(notInPerson(action, request) ?? missingScope(request));
  const asking = await early.principals();
  endIf(mayReach(world, asking, action) ? notProven(action, request) : failure("access.denied"));
  return asking;
}

/** Steps 2 and 3: the right, and then the input. */
async function checkedFor(world: World, request: ActionRequest, action: CatalogAction, early: Beforehand) {
  const asking = await askingFor(world, request, action, early);
  const checked = world.actions.checkInput(action.name, request.input);
  if (!checked.ok) {
    throw new Ended(failure("input.invalid", checked.code === "input.invalid" ? wrongIn(checked) : {}));
  }
  endIf(noSuchRole(world, action, checked.values) ?? withoutVersion(action, checked.seen));
  return { asking, values: checked.values, seen: checked.seen };
}

type Done = Extract<ActionAnswer, { readonly ok: true }>;
type InvalidInput = Extract<Refusal, { readonly code: "input.invalid" }>;

/** What the caller hears of their input (RFC 37 rule 16). The check wrote these texts, and no value is in them. */
const wrongIn = ({ faults, more }: InvalidInput): Pick<ActionFailure, "fields" | "faults" | "more"> => ({
  fields: [...new Set(faults.flatMap(({ field }) => field ?? []))],
  faults: faults.map(({ field = "", message }) => ({ field, expected: message.replace(/^Expected: (.*)\.$/su, "$1") })),
  ...(more ? { more } : {}),
});

/**
 * The function for each try. Time and IDs are the same in all of them (rule 27), and so is the input: each gets a copy of
 * its own, because code may change it.
 */
function tries(
  call: Ready,
  signal: AbortSignal,
): (attempt: Attempt, look: () => Promise<ActionFailure | undefined>) => Promise<ActionAnswer | Taken> {
  const { world, request, action, names, brought, values, seen, makeId, now, watch, ofRoute, repeat, tokenKey } = call;
  const { dueJobs, waits } = call;
  const { asker, cause } = request;
  const id = makeId();
  const number = request.job?.request ?? randomBytes(16).toString("hex");
  const { job } = request;
  const from = job && { name: action.name, chain: chainOf(action.name, job.chain), job };
  const ids: string[] = [];
  const nextTry = rememberHooks();
  const caller = callerOf(request);
  const member = "member" in asker ? { member: asker.member } : {};
  const oneTry = async (attempt: Attempt, look: () => Promise<ActionFailure | undefined>) => {
    await endJobOf(request, attempt);
    let next = 0;
    const newId = (): string => {
      const own = ids[next] ?? makeId();
      ids[next] = own;
      next += 1;
      return own;
    };
    const asking = await world.principalsOf(attempt.at, asker);
    if (!mayReach(world, asking, action)) {
      throw new Ended(failure("access.denied"));
    }
    const save = attempt.begin({ id, now, newId, action: action.name, cause, caller, waits, ...member });
    const sent = withTarget(fromTrash(readBy(names, action, asking), names, action, now), names, action, asking);
    // Then a record that has another version by now is not locked, and nobody waits behind a request that is refused.
    // Code never compares the version, so its target is always locked.
    const isSeen = (index: number) => action.source !== "code" && names[index]?.field === action.target;
    const named = sent.map((record, index) => (seen !== undefined && isSeen(index) ? { ...record, seen } : record));
    await loadNamed(save, [...named, ...recordsOf(brought, action, asking)]).catch(refusedIn);
    const bearers = bearersOf(action, asking);
    const asked = action.source === "code" ? {} : ({ asked: true } as const);
    const about = { name: action.name, by: asker, ...asked };
    const part = save.part(about, bearers);
    const events: Emitted[] = [];
    const emit = (event: Emitted) => {
      if (events.length >= mostEvents) {
        throw new RangeError(`One action names ${mostEvents} events at most.`);
      }
      events.push(event);
    };
    const enqueued = enqueuedBy(world, {
      ...{ asker, asking: () => asking, secret: request.secret, request: number, from, most: mostJobs },
    });
    const { later, jobs } = enqueued;
    const change = isOfRole(action) ? changeRole : isOfToken(action) ? changeToken : undefined;
    const checked = change
      ? await change(world, request, { action, values, seen, save, signal, tokenKey })
      : await perform(
          { world, request, action, seen, values: structuredClone(values), ...(ofRoute && { ofRoute }) },
          part,
          {
            ...{ bearers, now, newId, later, emit, signal, level: 1 },
            call: callerIn({ world, request, save, now, newId, later, emit, once: nextTry(), watch }),
          },
        );
    const output = outputOf(world, action, checked);
    endIf(await look()); // The log has what was rejected.
    if (!part.repeated) {
      const ofRequest = { found: sent, isJob: job !== undefined };
      await refuseHidden(world, save, enqueued.named(), ofRequest);
      const follow = async (happened: readonly Happened[]) => {
        const named = startFollowing({ world, action, now }, happened, enqueued);
        await refuseHidden(world, save, named, ofRequest);
        dueJobs.count = jobs.filter(({ after }) => after === 0).length;
      };
      const ended = save.end(events, jobs, follow);
      await ended.catch((error: unknown) => endOfSave(world, action, request, error));
    }
    // Always with the rights of who asks: the role of `runsAs` may know more.
    const sight = sightOf(save, about, asking);
    const cut = await cutFor(action, { given: values, output }, sight);
    const answer: Done = { ok: true, ...cut, repeated: part.repeated };
    return { answer, isTargetDeleted: deletedTarget(action, values, sight) !== undefined };
  };
  return async (attempt, look) => {
    if (repeat === undefined) {
      return (await oneTry(attempt, look)).answer;
    }
    // Before anything else, so whoever sent the same waits here.
    const claimed = await attempt.claimKey(repeat.key, repeat.inputHash);
    if (claimed !== "new") {
      return claimed;
    }
    const { answer, isTargetDeleted } = await oneTry(attempt, look);
    const more = { isOfRoute: ofRoute !== undefined, isTargetDeleted };
    await attempt.saveAnswer(repeat.key, keptOf(action, answer, more));
    return answer;
  };
}

/** Before any record is locked, so that two processes with the same job never wait for each other in a circle. */
async function endJobOf({ job }: ActionRequest, attempt: Attempt): Promise<void> {
  if (job !== undefined && !(await attempt.endJob(job))) {
    throw new JobLost("This job went to another process, or it is over.");
  }
}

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
