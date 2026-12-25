// Runs the hooks before an action (RFC 23 rules 20, 21, 23, 24, 31 and 33). Each may refuse it, or change its input.
import { isDeepStrictEqual } from "node:util";
import type { Principal } from "@unpublished/access";
import {
  type BeforeCall,
  type CatalogAction,
  type Checked,
  type DataAccess,
  noServices,
  type ReadAccess,
  RefusedByCode,
} from "@unpublished/contracts";
import type { NamedRecord } from "@unpublished/data";
import { isPlain } from "../plain-object.ts";
import { refused } from "./answer.ts";
import { readingContextFor } from "./context.ts";
import type { Hook } from "./hook-order.ts";
import { bearersOf, type Name, namesIn } from "./names.ts";
import { type ActionRequest, closing, Ended, failed, inputOf, type World, within } from "./perform.ts";
import type { Watch } from "./watch.ts";

const longestMessage = 200;
const mostMs = 2_000;

type Values = Checked["values"];
/** As `checkInput` gave it. */
export interface Input {
  readonly values: Values;
  readonly seen?: Checked["seen"] | undefined;
}

/** An ID that no caller sent. The hook that brought it in answers for it. */
export interface Brought {
  readonly name: Name;
  readonly hook: Hook;
}
/** The input after some of the hooks. */
export interface Prepared {
  readonly values: Values;
  readonly brought: readonly Brought[];
}

/** Where the hooks of one action run: before the transaction, or inside it for an action that another one called. */
export interface Before {
  readonly world: World;
  readonly request: ActionRequest;
  readonly action: CatalogAction;
  /** Whoever asked for the action, or the bearers of the one that called it. */
  readonly asking: readonly Principal[];
  readonly now: string;
  readonly signal: AbortSignal;
  readonly watch: Pick<Watch, "hook">;
  readonly readAs: (bearers: readonly Principal[]) => ReadAccess;
  /** Whether one of these is out of reach for its readers. */
  readonly isMissing: (records: readonly NamedRecord[]) => Promise<boolean>;
  /** Only inside the transaction, which can be tried again. */
  readonly once?: Once;
}

/** What a hook made of an input, and whether that is from the try before. Without `values`, it changed nothing. */
type Once = (key: string, run: () => Promise<Values | undefined>) => Promise<{ values?: Values; isOfBefore: boolean }>;

/** For all tries of one request. Each call of what it gives is one try (rule 33). */
export function rememberHooks(): () => Once {
  const known = new Map<string, Values | undefined>();
  return () => {
    const times = new Map<string, number>();
    return async (key, run) => {
      const time = times.get(key) ?? 0;
      times.set(key, time + 1); // The same action can be called twice with one input, and then its hooks run twice.
      const place = `${time} ${key}`;
      const isOfBefore = known.has(place);
      const values = isOfBefore ? known.get(place) : await run();
      known.set(place, values);
      return { ...(values && { values }), isOfBefore };
    };
  };
}

/** Whose rights a hook has: the plugin's own role, or for the app those of the action that it is on (rule 3). */
const bearersFor = ({ owner }: Hook, action: CatalogAction, asking: readonly Principal[]): readonly Principal[] =>
  owner === "app" ? bearersOf(action, asking) : [{ kind: "system", roles: [`${owner}.system`] }];

export const recordsOf = (
  brought: readonly Brought[],
  action: CatalogAction,
  asking: readonly Principal[],
): readonly NamedRecord[] =>
  brought.map(({ name: { collection, id }, hook }) => ({ collection, id, readers: bearersFor(hook, action, asking) }));

/** Step 6. */
export async function runBefore(around: Before, { values, seen }: Input): Promise<Prepared> {
  const { world, action } = around;
  const sent = namesIn(action, values);
  let prepared: Prepared = { values, brought: [] };
  for (const hook of world.before(action.name)) {
    prepared = await after(around, hook, { ...prepared, seen, sent });
  }
  return prepared;
}

interface Given extends Prepared {
  readonly seen: Checked["seen"] | undefined;
  /** The records that the caller named. */
  readonly sent: readonly Name[];
}

async function after(around: Before, hook: Hook, given: Given): Promise<Prepared> {
  const { action, asking, once = async (_, run) => ({ values: await run(), isOfBefore: false }) } = around;
  const run = () => passingOver(around, hook, () => changedBy(around, hook, given));
  // With the rights, because a hook that may read more can give another answer to the same input.
  const key = JSON.stringify([hook.id, bearersFor(hook, action, asking), given.values]);
  const { values, isOfBefore } = await once(key, run);
  if (values === undefined) {
    return given;
  }
  const isSame = (name: Name) => (other: Name) => other.field === name.field && other.id === name.id;
  const brought = namesIn(action, values)
    .filter((name) => !given.sent.some(isSame(name)))
    .map((name) => ({ name, hook: given.brought.find((one) => isSame(name)(one.name))?.hook ?? hook }));
  const own = brought.filter((one) => one.hook === hook);
  // In a later try this is step 9, and there the action ends (rule 21).
  const reaching = await passingOver(around, isOfBefore ? { ...hook, optional: false } : hook, async () => {
    if (own.length > 0 && (await around.isMissing(recordsOf(own, action, asking)))) {
      throw new HookFailed(outOfReach(own));
    }
    return { values, brought };
  });
  return reaching ?? given;
}

const outOfReach = (brought: readonly Brought[]) =>
  new Error(
    `${brought[0]?.hook.id} brought in a record that it may not read: ${brought.map(({ name }) => name.place).join(", ")}.`,
  );

/** For step 9, where it ends the action, also if the hook is optional. */
export const failedToReach = (world: World, action: CatalogAction, brought: Brought) =>
  failed(world, { name: action.name, hook: brought.hook.id }, outOfReach([brought]), "action.hook_failed");

/** The fault of a hook. Any other error is none, such as one of the database (rule 25). */
class HookFailed extends Error {
  /** Nothing more can be saved, so an optional hook cannot be passed over either. */
  readonly isFinal: boolean;

  constructor(cause: unknown, isFinal = false) {
    super("", { cause });
    this.isFinal = isFinal;
  }
}

/** Undefined if an optional hook failed (rule 24). */
async function passingOver<T>(
  { world, action: { name } }: Before,
  { id, optional }: Hook,
  work: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof HookFailed)) {
      throw error;
    }
    if (!optional || error.isFinal) {
      throw new Ended(failed(world, { name, hook: id }, error.cause, "action.hook_failed"));
    }
    world.report({ action: name, hook: id, error: error.cause });
    return undefined;
  }
}

/** Runs the hook. Gives the new input, or nothing if it changed none. */
async function changedBy(around: Before, hook: Hook, given: Given): Promise<Values | undefined> {
  const { world, action, signal } = around;
  const { ctx, end } = contextOf(around, hook);
  const { refuse, heard } = refusing(hook.id);
  const limit = AbortSignal.timeout(mostMs);
  const call: BeforeCall = { input: inputOf(action, structuredClone(given.values)), refuse };
  const work = () => around.watch.hook(action.name, hook, () => hook.run(ctx as never, call as never));
  const outcome = await within(AbortSignal.any([signal, limit]), () => closing(work, end), end).catch(
    (reason: unknown) => {
      if (signal.aborted) {
        throw reason; // The time of the whole action.
      }
      const error = new Error(`${hook.id} took longer than ${mostMs / 1000} seconds.`);
      return { ...end(), ran: { error, isLate: true } };
    },
  );
  const { first, running, ran } = outcome;
  if (first !== undefined) {
    throw first.error;
  }
  const { message, wrong } = heard();
  if (message !== undefined) {
    throw new Ended(refused("action.refused", message, { hook: hook.id }));
  }
  if ("error" in ran && ran.error instanceof RefusedByCode) {
    throw new Ended(refused("action.refused", ran.error.message, { hook: hook.id }));
  }
  if ("isLate" in ran) {
    // A call that still runs inside the transaction would go on beside the action (rule 24).
    throw new HookFailed(ran.error, around.once !== undefined && running.length > 0);
  }
  if (running.length > 0) {
    const text = `${hook.id} ended while a call of ctx still ran: ${running.join(", ")}. Write await before each call.`;
    throw new Ended(failed(world, { name: action.name, hook: hook.id }, new Error(text)));
  }
  if (wrong !== undefined || "error" in ran) {
    throw new HookFailed(wrong ?? ("error" in ran ? ran.error : undefined));
  }
  try {
    return newInput(world, action, hook, given, ran.value);
  } catch (error) {
    throw new HookFailed(error); // A proxy can throw as well.
  }
}

function contextOf({ world, request, action, asking, now, readAs }: Before, hook: Hook) {
  const { id, owner } = hook;
  const bearers = bearersFor(hook, action, asking);
  const read = readAs(bearers);
  const { workspaceId } = request;
  const { settings } = world.contextOf(owner, { workspaceId, bearers, data: read as DataAccess });
  const late = (error: Error) => world.report({ action: action.name, hook: id, error });
  return readingContextFor({
    id,
    read,
    collections: world.collections,
    services: world.services ?? noServices,
    settings,
    now,
    late,
  });
}

/** `heard` says what counts, also if the hook caught what `refuse` throws. */
function refusing(id: string) {
  let message: string | undefined;
  let wrong: Error | undefined;
  const refuse = (given: unknown): never => {
    const length = typeof given === "string" ? [...given].length : 0;
    if (length === 0 || length > longestMessage) {
      wrong ??= new TypeError(
        `${id} refused with a wrong message. It has to be a text of 1 to ${longestMessage} characters.`,
      );
      throw wrong;
    }
    message ??= String(given);
    throw new Error(`${id} refused the action.`);
  };
  return { refuse, heard: () => ({ message, wrong }) };
}

/** Rules 20 and 21. `checkInput` gives a copy, so what the hook does with its own later counts for nothing. */
function newInput(
  { actions }: World,
  { name, target, input }: CatalogAction,
  { id }: Hook,
  { values, seen }: Given,
  given: unknown,
): Values | undefined {
  if (given === undefined) {
    return undefined;
  }
  const property = isPlain(given) ? Object.getOwnPropertyDescriptor(given, "input") : undefined;
  if (property === undefined || !("value" in property) || Reflect.ownKeys(Object(given)).length !== 1) {
    throw new TypeError(`${id} gave something else than { input }. A hook that refuses has to call refuse.`);
  }
  const checked = actions.checkInput(name, property.value);
  if (!checked.ok) {
    const faults = checked.code === "input.invalid" ? checked.faults : [];
    const list = faults.map(({ field, message }) => (field === undefined ? message : `${field}: ${message}`));
    throw new TypeError(`${id} gave a wrong input for ${name}. ${list.join(" ")}`);
  }
  if (target !== undefined && checked.values[target] !== values[target]) {
    throw new TypeError(`${id} changed the field ${target}. A hook cannot give an action another target.`);
  }
  // Otherwise a request that is sent twice would save two records.
  const chosen = Object.keys(input).find((field) => input[field]?.settings.new === true);
  if (chosen !== undefined && checked.values[chosen] !== values[chosen]) {
    throw new TypeError(`${id} changed the field ${chosen}. A hook cannot choose the ID of a new record.`);
  }
  if (checked.seen !== undefined && !isDeepStrictEqual(checked.seen, seen)) {
    throw new TypeError(`${id} changed the version that the caller had seen.`);
  }
  return checked.values;
}
