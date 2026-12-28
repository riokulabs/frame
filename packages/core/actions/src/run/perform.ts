// Runs the code of an action once, inside a transaction (step 10 of RFC 23), and says what ends it.
import { randomInt } from "node:crypto";
import type { Asker, Principal } from "@unpublished/access";
import {
  type ActionContext,
  type Actions,
  AmountError,
  type CatalogAction,
  type Checked,
  noServices,
  RefusedByCode,
  safeValue,
  Undeclared,
} from "@unpublished/contracts";
import { DataError, type Emitted, type JobInTry, type PartAccess } from "@unpublished/data";
import type { Model } from "@unpublished/schema";
import { splitName } from "../catalog/catalog.ts";
import { withNames } from "../input/input.ts";
import { saysOfAmount } from "./amounts.ts";
import { type ActionFailure, failure, failureOfData, type OutputCheck, refused } from "./answer.ts";
import { CallFailed, type Context, type ContextError, contextFor } from "./context.ts";
import type { Hook } from "./hook-order.ts";
import type { Enqueued, FindJob } from "./later.ts";
import type { ActionReport, FailureCode, RunnerOptions } from "./make-runner.ts";
import { isRestore, type Name } from "./names.ts";

export interface ActionRequest {
  readonly workspaceId: string;
  readonly asker: Asker;
  /** Only the runner writes it: the ID of the secret with which a token asks. */
  readonly secret?: string;
  /**
   * Whoever asks has just signed in. Absent: no. It belongs to this request alone: it is in no job, history or repeat key,
   * and no code of an app or a plugin gets it.
   */
  readonly proven?: boolean;
  readonly action: string;
  readonly input: unknown;
  readonly key?: string;
  /**
   * `key` is the ID of a signed message. It counts for this long and whoever asks, and also if the rest of the message is
   * another one: some senders change a count in it when they send it again.
   */
  readonly once?: "30 days" | "always";
  readonly cause: "request" | "job" | "import" | "command";
  /** The job whose changes these are. It ends with them: both are saved, or neither. */
  readonly job?: RunningJob;
}

export interface RunningJob extends JobInTry {
  /** The number of the request from which it follows. Those that it starts get the same. */
  readonly request: string;
  /** What stands in its row. */
  readonly chain?: unknown;
  /** How many jobs may follow from the request, by its row or its definition. */
  readonly upTo?: number;
  /**
   * Whoever caused it, also if it runs with a role: a job that it starts without a role runs for them. `secret` is that of their
   * token.
   */
  readonly startedBy: { readonly asker: Asker; readonly secret?: string };
}

/** The job went to another process, or is over already. Nothing was saved, and nobody waits for an answer. */
export class JobLost extends Error {}

/**
 * A job gave a record to another one that is hidden from it now, or gone. Nothing was saved. This is not the same as a record that
 * its own code reads in vain: the list that it read can be another one in the next try.
 */
export class HiddenFromJob extends Error {}

/** Whoever a job runs for may do nothing here any more, so it cannot start others. Nothing was saved. */
export class JobForNobody extends Error {
  readonly code: "auth.principal_inactive" | "auth.token_ended";

  constructor(code: JobForNobody["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * The function of a route that changes records. It comes with the request, and the catalog has none for this action. So no
 * other way to an action can run it. If it gives a failure, nothing is saved. `answer` is what a repeat gets, as a
 * text. Without it, a repeat hears that it cannot be shown again.
 */
export type RouteFunction = (
  ctx: ActionContext,
  input: Checked["values"],
) => Promise<ActionFailure | { readonly ok: true; readonly answer?: string }>;

export interface World extends RunnerOptions {
  readonly byName: ReadonlyMap<string, CatalogAction>;
  readonly collections: readonly string[];
  /** The names of the steps of a collection, such as "issue". */
  readonly stepsOf: (collection: string) => readonly string[];
  /** Those that run before this action, in their order. */
  readonly before: (action: string) => readonly Hook[];
  readonly checkJob: Actions["checkInput"];
  readonly findJob: FindJob;
  readonly checkOutput: (action: CatalogAction, given: unknown) => OutputCheck;
}

/** What stays the same in each try. */
export interface Call {
  /** The records that the input names. */
  readonly names: readonly Name[];
  readonly world: World;
  readonly request: ActionRequest;
  readonly action: CatalogAction;
  readonly values: Checked["values"];
  /** Which version of the target the caller had seen. */
  readonly seen: Checked["seen"];
  readonly makeId: () => string;
  /** Only for the action of a route. */
  readonly ofRoute?: RouteFunction;
}

/** Ends the request, and undoes the transaction if there is one. `answer` is what the caller hears. */
export class Ended extends Error {
  readonly answer: ActionFailure;

  constructor(answer: ActionFailure) {
    super(answer.code);
    this.answer = answer;
  }
}

export interface Run {
  readonly bearers: readonly Principal[];
  readonly now: string;
  readonly newId: () => string;
  readonly later: Enqueued["later"];
  /** Keeps an event for the end of the action. */
  readonly emit: (event: Emitted) => void;
  /** Aborted when the time of the action is over. */
  readonly signal: AbortSignal;
  /** How deep it is called. The outermost action has 1 (rule 32). */
  readonly level: number;
  /** Runs an action that the code calls. */
  readonly call: (from: Caller, name: string, input: unknown) => Promise<Readonly<Record<string, unknown>>>;
}
/** The action whose code calls another one. */
export interface Caller extends Pick<Run, "bearers" | "level" | "signal"> {
  readonly action: CatalogAction;
}

/** What code gets: of the action, and of a hook on it. */
export const inputOf = (action: CatalogAction, values: Checked["values"]): Checked["values"] =>
  withNames(values, Object.keys(action.input), `The input of ${action.name}`);

/** Code may change its input, and nobody else is to see that. What an action of the model does changes nothing in it. */
export const inputFor = (action: CatalogAction, values: Checked["values"], isOfRoute = false): Checked["values"] =>
  action.source === "code" || isOfRoute ? structuredClone(values) : values;

/** Step 10. */
export async function perform(
  { world, request, action, values, seen, ofRoute }: Omit<Call, "makeId" | "names">,
  part: PartAccess,
  run: Run,
): Promise<OutputCheck> {
  const { bearers, signal, level, call, now, newId, later, emit } = run;
  const { workspaceId } = request;
  const { collections, stepsOf } = world;
  const { settings } = world.contextOf(action.owner, { workspaceId, bearers, data: part.data });
  const late = (error: Error) => world.report({ action: action.name, error });
  let over: AbortController | undefined;
  let from: Parameters<typeof call>[0] | undefined;
  /** Made for the first action that it calls. One that it did not wait for ends with it. */
  const asCaller = () => {
    over ??= new AbortController();
    from ??= { action, bearers, level, signal: AbortSignal.any([signal, over.signal]) };
    return from;
  };
  const { ctx, collectionOf, end } = contextFor({
    action,
    data: part.data,
    hasRight: async (...asked) => world.access.hasRight(bearers, { asked }),
    collections,
    stepsOf,
    services: (world.services ?? noServices).of(action.owner),
    settings,
    now,
    newId,
    later: (job, input, options) => later(action, job, input, options),
    late,
    asks: world.asksData,
    emit: (name, record) => emit({ name, record, part: part.place }),
    run: (name, input) => call(asCaller(), name, input),
  });
  const code = ofRoute ?? world.run.get(action.name);
  const work = () =>
    action.source === "code"
      ? code?.(ctx, inputOf(action, values) as never)
      : ofModel(world, { action, values, seen }, part, collectionOf);
  // When the time is over, `end` closes `ctx`, so the code can change nothing more.
  const { ran, first, running, forgotten } = await within(signal, () => closing(work, end), end).finally(() =>
    over?.abort(),
  );
  if (first !== undefined) {
    throw failureOfContext(world, action, first);
  }
  if (forgotten !== undefined) {
    throw new Ended(failed(world, action, forgotten)); // Also if the code refused: it decided that without the answer.
  }
  if ("error" in ran) {
    throw failureOfCode(world, action, ran.error);
  }
  if (running.length > 0) {
    const text = `${action.name} ended while a call of ctx still ran: ${running.join(", ")}. Write await before each call.`;
    throw new Ended(failed(world, action, new Error(text)));
  }
  if (ofRoute !== undefined) {
    const { ok, ...values } = ran.value as Awaited<ReturnType<RouteFunction>>;
    if (!ok) {
      throw new Ended(ran.value as ActionFailure);
    }
    return { ok, values, extra: [] };
  }
  try {
    return world.checkOutput(action, ran.value);
  } catch (error) {
    throw new Ended(failed(world, action, error)); // An output that is a proxy can throw.
  }
}

/** What it does is no method of `ctx`, so nothing has noted its error. */
const isOutsideOfContext = (action: CatalogAction) => action.source === "transition" || isRestore(action);

/** What an action of the model does. */
async function ofModel(
  { model }: World,
  { action, values, seen }: Pick<Call, "action" | "values" | "seen">,
  part: PartAccess,
  collectionOf: Context["collectionOf"],
): Promise<Readonly<Record<string, unknown>>> {
  if (action.target === undefined) {
    return collectionOf(action.creates[0] ?? "").create(values);
  }
  const { [action.target]: target, ...given } = values;
  const id = String(target);
  const collection = String(action.input[action.target]?.settings.collection);
  if (isRestore(action)) {
    const { version } = await part.restore(collection, id);
    return { id, version };
  }
  if (action.source === "collection" && action.deletes.length > 0) {
    await collectionOf(collection).delete(id, seen);
    return { id };
  }
  if (action.source === "collection") {
    const { version } = await collectionOf(collection).update(id, given, seen);
    return { id, version };
  }
  const { own } = splitName(action.name);
  const { version } = await part.move(collection, id, own, given, seen);
  return { id, version, ...stateAfter(model, collection, own) };
}

/** The state that a transition leads to, by the name of its field. */
function stateAfter({ collections }: Model, collection: string, action: string): Readonly<Record<string, string>> {
  const fields = collections.find(({ name }) => name === collection)?.fields ?? [];
  const states = fields.flatMap((field) => {
    const to = field.type === "state" ? field.transitions.find((one) => one.action === action)?.to : undefined;
    const after = field.type === "state" ? field.states.find(({ id }) => id === to?.id) : undefined;
    return after === undefined ? [] : [[field.name, after.name]];
  });
  return Object.fromEntries(states);
}

type Ran = { readonly value: unknown } | { readonly error: unknown };

/** Waits for `work`, but fails with the reason of `signal` once that says so, and first calls `stop`. */
export async function within<T>(signal: AbortSignal, work: () => Promise<T>, stop: () => void = () => {}): Promise<T> {
  signal.throwIfAborted(); // It says so only once, and that may have been before.
  const over = Promise.withResolvers<never>();
  const end = () => {
    stop();
    over.reject(signal.reason);
  };
  signal.addEventListener("abort", end, { once: true });
  try {
    return await Promise.race([work(), over.promise]);
  } finally {
    signal.removeEventListener("abort", end);
  }
}

/** Nothing stands between the end of the code and that of its `ctx`: a call that still ran could end in between. */
export async function closing(
  work: () => unknown,
  end: Context["end"],
): Promise<{ ran: Ran } & ReturnType<Context["end"]>> {
  try {
    const value = await work();
    return { ...end(), ran: { value } };
  } catch (error) {
    return { ...end(), ran: { error } };
  }
}

/** What ends the try after code that threw something which is no error of its `ctx`. */
function failureOfCode(world: World, action: CatalogAction, error: unknown): unknown {
  if (error instanceof RefusedByCode) {
    return new Ended(refused("action.refused", error.message, { action: action.name }));
  }
  if (isOutsideOfContext(action)) {
    return error instanceof DataError ? new Ended(failureOfData(error, action)) : error;
  }
  return new Ended(failed(world, action, error));
}

/** What ends the try. An error of the database goes to `data` as it is, because it may lead to another try. */
function failureOfContext(world: World, action: CatalogAction, { error, failure: told }: ContextError): unknown {
  if (told !== undefined) {
    if (action.runsAs !== undefined && !(error instanceof CallFailed)) {
      world.report({ action: action.name, error }); // The caller hears only a part of it.
    }
    return new Ended(told);
  }
  if (error instanceof AmountError) {
    const { fields } = error;
    // With `runsAs`, the role may read more than whoever asked.
    return new Ended({
      ...failed(world, action, error),
      ...(action.runsAs === undefined && fields.length > 0 && { fields }),
    });
  }
  return error instanceof Undeclared ? new Ended(failed(world, action, error, "action.undeclared")) : error;
}

export function outputOf(world: World, action: CatalogAction, checked: OutputCheck): Readonly<Record<string, unknown>> {
  if (!checked.ok) {
    throw new Ended(failed(world, action, new Error(checked.wrong.join("\n"))));
  }
  if (checked.extra.length > 0) {
    const names = checked.extra.map(safeValue).join(", ");
    world.report({ action: action.name, error: new Error(`These are no fields of the output: ${names}.`) });
  }
  return checked.values;
}

/** The caller gets a number and no text, and the report has both (rule 34). */
export function failed(
  { report }: World,
  { name, hook }: Pick<ActionReport, "hook"> & { readonly name: string },
  error: unknown,
  code: FailureCode = "action.failed",
  known?: NonNullable<ActionReport["known"]>,
): ActionFailure {
  const request = String(randomInt(10 ** 11, 10 ** 12));
  const ofHook = hook === undefined ? {} : { hook };
  report({ action: name, ...ofHook, request, code, error, ...(known && { known }) });
  if (error instanceof AmountError) {
    const message = `${hook ?? name} ${saysOfAmount(error)}. Nothing was saved. Tell the operator the number.`;
    return refused(error.code, message, { action: name, ...ofHook, request });
  }
  return failure(code, code === "action.failed" ? { request } : { action: name, ...ofHook, request });
}
