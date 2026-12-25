// The path of a request (RFC 23 rule 7). The first step that fails is the answer.
import { randomBytes, randomUUIDv7 } from "node:crypto";
import type { Principal } from "@unpublished/access";
import type { CatalogAction, Json, Refusal } from "@unpublished/contracts";
import type { Attempt } from "@unpublished/data";
import { hashOf, plainForm } from "@unpublished/schema";
import {
  type ActionAnswer,
  type ActionFailure,
  cutFor,
  failure,
  failureOfDatabase,
  notAvailable,
  sightOf,
} from "./answer.ts";
import { type Brought, failedToReach, type Input, recordsOf, rememberHooks, runBefore } from "./hooks.ts";
import { enqueuedBy } from "./later.ts";
import { bearersOf, Hidden, loadNamed, missingFrom, type Name, namesIn, readBy, withTarget } from "./names.ts";
import { callerIn } from "./nested.ts";
import { type ActionRequest, type Call, Ended, failed, outputOf, perform, type World, within } from "./perform.ts";
import { changeRole, findOfRole, isOfRole, noSuchRole, notInPerson, notProven } from "./role-actions.ts";
import { endIf, find, findOfMember, mayAsk, notBuilt, refusedAtEnd, refusedIn, tooRisky } from "./steps.ts";
import {
  changeToken,
  checkScope,
  findOfToken,
  isOfToken,
  mayReachToken,
  missingScope,
  withoutVersion,
} from "./token-actions.ts";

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

export async function runAction(world: World, given: ActionRequest): Promise<ActionAnswer> {
  const request = ownCopy(given);
  checkScope(request);
  const makeId = world.newIds?.(request.workspaceId) ?? (() => randomUUIDv7());
  const action = findAsked(world, request.action);
  if (action === undefined) {
    return failure("action.unknown");
  }
  let time: AbortSignal | undefined;
  try {
    const { asking, ...checked } = await checkedFor(world, request, action);
    const signal = AbortSignal.timeout(mostMs);
    time = signal;
    const now = (world.now?.() ?? new Date()).toISOString();
    const call = { world, request, action, seen: checked.seen, makeId, now };
    const prepared = await prepare(call, asking, checked, signal);
    const { inTry = (_, run) => run(async () => true) } = world;
    const oneTry = tries({ ...call, ...prepared }, signal);
    const watched = (attempt: Attempt) => inTry(action.name, (isClean) => oneTry(attempt, isClean));
    const answer = world.data.attempt(request.workspaceId, watched, signal);
    return await answer.catch(async (error: unknown) => {
      if (error instanceof Hidden) {
        return within(signal, () => hiddenLater({ ...call, ...prepared }, error));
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

/** A call whose hooks ran. `names` are those that the caller sent, and that are still in the input. */
type Ready = Call & { readonly brought: readonly Brought[]; readonly now: string };

/** Steps 5 to 7. */
async function prepare(
  { world, request, action, now }: Pick<Ready, "world" | "request" | "action" | "now">,
  asking: readonly Principal[],
  checked: Input,
  signal: AbortSignal,
): Promise<Pick<Ready, "values" | "names" | "brought">> {
  const { workspaceId } = request;
  const later = request.key === undefined ? notBuilt(action, checked.values) : notAvailable("a request with a key");
  const sent = namesIn(action, checked.values);
  const missing = () => missingFrom(world.data, workspaceId, sent, readBy(sent, action, asking));
  const refusal = later ?? (await within(signal, missing));
  if (refusal !== undefined) {
    throw new Ended(refusal);
  }
  const { values, brought } = await runBefore(
    {
      ...{ world, request, action, asking, now, signal },
      readAs: (bearers) => world.data.read(workspaceId, bearers),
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
    await checkedFor(world, request, action);
    return notAvailable("a dry run");
  } catch (error) {
    return error instanceof Ended ? error.answer : outside(world, action, error);
  }
}

/** Steps 2 and 3: the right, and then the input. */
async function checkedFor(world: World, request: ActionRequest, action: CatalogAction) {
  endIf(notInPerson(action, request) ?? missingScope(request));
  const asking = await world.data.at(request.workspaceId, (at) => world.principalsOf(at, request.asker));
  endIf(mayReach(world, asking, action) ? notProven(action, request) : failure("access.denied"));
  const checked = world.actions.checkInput(action.name, request.input);
  if (!checked.ok) {
    throw new Ended(failure("input.invalid", checked.code === "input.invalid" ? wrongIn(checked) : {}));
  }
  endIf(noSuchRole(world, action, checked.values) ?? withoutVersion(action, checked.seen));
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
 * The function for each try. Time and IDs are the same in all of them (rule 27), and so is the input: each gets a copy of
 * its own, because code may change it.
 */
function tries(
  call: Ready,
  signal: AbortSignal,
): (attempt: Attempt, isClean: () => Promise<boolean>) => Promise<ActionAnswer> {
  const { world, request, action, names, brought, values, seen, makeId, now } = call;
  const { asker, cause } = request;
  const id = makeId();
  const number = randomBytes(16).toString("hex");
  const ids: string[] = [];
  const nextTry = rememberHooks();
  const caller = `${asker.kind}:${hashOf(plainForm(asker as unknown as Json)).replace("sha256:", "")}`;
  const member = "member" in asker ? { member: asker.member } : {};
  return async (attempt, isClean) => {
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
    const save = attempt.begin({ id, now, newId, action: action.name, cause, caller, ...member });
    const sent = withTarget(readBy(names, action, asking), names, action, asking);
    // Then a record that has another version by now is not locked, and nobody waits behind a request that is refused.
    // Code never compares the version, so its target is always locked.
    const isSeen = (index: number) => action.source !== "code" && names[index]?.field === action.target;
    const named = sent.map((record, index) => (seen !== undefined && isSeen(index) ? { ...record, seen } : record));
    await loadNamed(save, [...named, ...recordsOf(brought, action, asking)]).catch(refusedIn);
    const bearers = bearersOf(action, asking);
    const asked = action.source === "code" ? {} : ({ asked: true } as const);
    const about = { name: action.name, by: asker, ...asked };
    const part = save.part(about, bearers);
    const { later, jobs } = enqueuedBy(world.checkJob, asker, number);
    const change = isOfRole(action) ? changeRole : isOfToken(action) ? changeToken : undefined;
    const checked = change
      ? await change(world, request, { action, values, seen, save, signal })
      : await perform({ world, request, action, seen, values: structuredClone(values) }, part, {
          ...{ bearers, now, newId, later, signal, level: 1 },
          call: callerIn({ world, request, save, now, newId, later, once: nextTry() }),
        });
    const output = outputOf(world, action, checked);
    await endUnlessClean(action, isClean);
    if (!part.repeated) {
      await save.end([], jobs).catch((error: unknown) => refusedAtEnd(error, action));
    }
    // Always with the rights of who asks: the role of `runsAs` may know more.
    const sight = sightOf(save, about, asking);
    const cut = await cutFor(action, { given: values, output }, sight);
    return { ok: true, ...cut, repeated: part.repeated };
  };
}

/** A function that nobody waited for could have been the one that refuses. The log has what was rejected. */
async function endUnlessClean({ source }: CatalogAction, isClean: () => Promise<boolean>): Promise<void> {
  // For any other action, no code of the app or of a plugin runs in a try.
  endIf(source === "code" && !(await isClean()) ? failure("action.failed") : undefined);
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
