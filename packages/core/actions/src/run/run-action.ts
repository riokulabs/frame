// The path of a request (RFC 23 rule 7). The first step that fails is the answer.
import { randomUUIDv7 } from "node:crypto";
import type { CatalogAction, Json, Refusal } from "@unpublished/contracts";
import type { Attempt, NamedRecord } from "@unpublished/data";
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
import { bearersOf, Hidden, loadNamed, missingFrom, namesIn, readBy, withTarget } from "./names.ts";
import { callerIn } from "./nested.ts";
import { type ActionRequest, type Call, Ended, failed, outputOf, perform, type World, within } from "./perform.ts";
import { find, mayAsk, notBuilt, refusedIn, testsEnd, tooRisky } from "./steps.ts";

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
    const later =
      request.key === undefined
        ? (testsEnd(world, asking, action) ?? notBuilt(action, values))
        : notAvailable("a request with a key");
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
 * The function for each try. Time and IDs are the same in all of them (rule 27), and so is the input: each gets a copy of
 * its own, because code may change it.
 */
function tries(call: Call, signal: AbortSignal): (attempt: Attempt) => Promise<ActionAnswer> {
  const { world, request, action, names, values, seen, makeId } = call;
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
    const later = testsEnd(world, asking, action); // They can have other roles by now.
    if (later !== undefined) {
      throw new Ended(later);
    }
    const save = attempt.begin({ id, now, newId, action: action.name, cause, caller, ...member });
    await loadNamed(save, withTarget(readBy(names, action, asking), names, action, asking)).catch(refusedIn);
    const bearers = bearersOf(action, asking);
    const asked = action.source === "code" ? {} : ({ asked: true } as const);
    const part = save.part({ name: action.name, by: asker, ...asked }, bearers);
    const checked = await perform({ world, request, action, seen, values: structuredClone(values) }, part, {
      ...{ bearers, now, newId, signal, level: 1 },
      call: callerIn({ world, request, save, now, newId }),
    });
    const output = outputOf(world, action, checked);
    if (!part.repeated) {
      await save.end([]);
    }
    // Always with the rights of who asks: the role of `runsAs` may know more.
    const sight = sightOf(save, { name: action.name, by: asker }, asking);
    const cut = await cutFor(action, { given: values, output }, sight);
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
