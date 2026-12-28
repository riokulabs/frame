// One try of an action in its transaction: steps 8 to 11 of the path of a request (RFC 23 rule 7).
import { randomBytes } from "node:crypto";
import type { Principal } from "@unpublished/access";
import type { CatalogAction } from "@unpublished/contracts";
import { type Attempt, type Emitted, type Happened, mostEvents } from "@unpublished/data";
import { type ActionAnswer, type ActionFailure, cutFor, deletedTarget, failure, sightOf } from "./answer.ts";
import type { Beforehand } from "./beforehand.ts";
import { chainOf } from "./chain.ts";
import { endOfSave } from "./end-of-save.ts";
import { startFollowing } from "./follow.ts";
import { type Brought, recordsOf, rememberHooks } from "./hooks.ts";
import { enqueuedBy, mostJobs, refuseHidden } from "./later.ts";
import { bearersOf, fromTrash, loadNamed, readBy, withTarget } from "./names.ts";
import { callerIn } from "./nested.ts";
import { type ActionRequest, type Call, Ended, inputFor, JobLost, outputOf, perform, type World } from "./perform.ts";
import { callerOf, keptOf, type Repeat, type Taken } from "./repeat-key.ts";
import { changeRole, isOfRole } from "./role-actions.ts";
import { endIf, mayAsk, refusedIn } from "./steps.ts";
import { changeToken, isOfToken, mayReachToken } from "./token-actions.ts";
import type { Watch } from "./watch.ts";

/** A call whose hooks ran. `names` are those that the caller sent, and that are still in the input. */
export type Ready = Call & {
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

type Done = Extract<ActionAnswer, { readonly ok: true }>;
type Look = () => Promise<ActionFailure | undefined>;
export interface Tries {
  /** Asks first who may do this, and takes the repeat key. */
  whole(attempt: Attempt, look: Look): Promise<ActionAnswer | Taken>;
  /** For whoever did both in this transaction, and has just found all records that the caller named. */
  checked(attempt: Attempt, look: Look, asking: readonly Principal[]): Promise<ActionAnswer>;
}

/** The right, or for a token of one's own none. */
export const mayReach = (world: World, asking: readonly Principal[], action: CatalogAction): boolean =>
  mayReachToken(action, asking) || mayAsk(world, asking, action);

/**
 * The functions for each try. Time and IDs are the same in all of them (rule 27), and so is the input: each gets a copy of
 * its own, because code may change it.
 */
export function tries(call: Ready, signal: AbortSignal): Tries {
  const { world, request, action, names, brought, values, seen, makeId, now, watch, ofRoute, repeat, tokenKey } = call;
  const { dueJobs, waits } = call;
  const { asker, cause } = request;
  const id = makeId();
  const number = request.job?.request ?? world.requestNumber?.() ?? randomBytes(16).toString("hex");
  const { job } = request;
  const from = job && { name: action.name, chain: chainOf(action.name, job.chain), job };
  const ids: string[] = [];
  const nextTry = rememberHooks();
  let known: string | undefined;
  /** Only a new record whose ID was given needs it, and working it out costs a hash. */
  const callerWhenNeeded = () => {
    known ??= callerOf(request);
    return known;
  };
  const member = "member" in asker ? { member: asker.member } : {};
  const askingIn = async (attempt: Attempt) => {
    await endJobOf(request, attempt);
    const asking = await world.principalsOf(attempt.at, asker);
    if (!mayReach(world, asking, action)) {
      throw new Ended(failure("access.denied"));
    }
    return asking;
  };
  /** `areFound`: the records that the caller named were looked up in this transaction. */
  const oneTry = async (attempt: Attempt, look: Look, asking: readonly Principal[], areFound: boolean) => {
    let next = 0;
    const newId = (): string => {
      const own = ids[next] ?? makeId();
      ids[next] = own;
      next += 1;
      return own;
    };
    const save = attempt.begin({
      ...{ id, now, newId, action: action.name, cause, waits, ...member },
      get caller() {
        return callerWhenNeeded();
      },
    });
    const sent = withTarget(fromTrash(readBy(names, action, asking), names, action, now), names, action, asking);
    // Then a record that has another version by now is not locked, and nobody waits behind a request that is refused.
    // Code never compares the version, so its target is always locked.
    const isSeen = (index: number) => action.source !== "code" && names[index]?.field === action.target;
    const named = sent.map((record, index) => ({
      ...{ ...record, isSent: true as const },
      ...(seen !== undefined && isSeen(index) && { seen }),
    }));
    await loadNamed(save, [...named, ...recordsOf(brought, action, asking)], areFound).catch(refusedIn);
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
    const own = inputFor(action, values, ofRoute !== undefined);
    const change = isOfRole(action) ? changeRole : isOfToken(action) ? changeToken : undefined;
    const checked = change
      ? await change(world, request, { action, values, seen, save, signal, tokenKey })
      : await perform(
          { world, request, action, seen, values: own, ...(ofRoute && { ofRoute }) },
          part,
          {
            ...{ bearers, now, newId, later, emit, signal, level: 1 },
            call: callerIn({ world, request, save, now, newId, later, emit, once: nextTry(), watch }),
          },
        );
    const output = outputOf(world, action, checked);
    endIf(await look()); // The log has what was rejected.
    if (!part.repeated) {
      const refusedLate = (error: unknown) => endOfSave(world, action, request, error);
      const ofRequest = { found: sent, isJob: job !== undefined };
      // It can read, and then what the action has changed is written before that.
      await refuseHidden(world, save, enqueued.named(), ofRequest).catch(refusedLate);
      const follow = async (happened: readonly Happened[], settle: () => Promise<void>) => {
        if (happened.some(({ name }) => world.follows?.has(name))) {
          await settle();
        }
        const named = startFollowing({ world, action, now, save }, happened, enqueued);
        await refuseHidden(world, save, named, ofRequest);
        dueJobs.count = jobs.filter(({ after }) => after === 0).length;
      };
      await save.end(events, jobs, follow).catch(refusedLate);
    }
    // Always with the rights of who asks: the role of `runsAs` may know more.
    const sight = sightOf(save, about, asking);
    const cut = await cutFor(action, { given: values, output }, sight);
    const answer: Done = { ok: true, ...cut, repeated: part.repeated };
    return { answer, isTargetDeleted: deletedTarget(action, values, sight) !== undefined };
  };
  const kept = async (attempt: Attempt, { answer, isTargetDeleted }: Awaited<ReturnType<typeof oneTry>>) => {
    if (repeat !== undefined) {
      const more = { isOfRoute: ofRoute !== undefined, isTargetDeleted };
      await attempt.saveAnswer(repeat.key, keptOf(action, answer, more));
    }
    return answer;
  };
  return {
    async whole(attempt, look) {
      // Before anything else, so whoever sent the same waits here.
      const claimed = repeat === undefined ? "new" : await attempt.claimKey(repeat.key, repeat.inputHash);
      return claimed === "new" ? kept(attempt, await oneTry(attempt, look, await askingIn(attempt), false)) : claimed;
    },
    checked: async (attempt, look, asking) => kept(attempt, await oneTry(attempt, look, asking, true)),
  };
}

/** Before any record is locked, so that two processes with the same job never wait for each other in a circle. */
async function endJobOf({ job }: ActionRequest, attempt: Attempt): Promise<void> {
  if (job !== undefined && !(await attempt.endJob(job))) {
    throw new JobLost("This job went to another process, or it is over.");
  }
}
