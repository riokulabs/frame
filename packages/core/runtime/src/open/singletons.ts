// What a running app makes once: at its first use, for all requests, until the app stops. Each app has its own, also if two
// of them in one process have loaded the same file.
import {
  type KnownSingletons,
  type Log,
  type Measure,
  type Secret,
  ServiceError,
  type Settings,
  type SingletonDefinition,
  type SingletonFake,
  safeText,
} from "@unpublished/contracts";
import type { ShownError } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";

/** Like the start and the stop of a plugin. In milliseconds. */
const limits = { create: 10_000, close: 5_000 };

export interface CloseProblem {
  readonly code: "service.close_failed";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
export interface Singletons {
  /** What `use` gives. Nothing for one that `owner` does not have: `app`, or the key of a plugin. */
  give(singleton: SingletonDefinition, owner?: string): object | undefined;
  /** Only after everything that could use one has ended. When `over` is aborted, nobody waits any longer. */
  close(over: AbortSignal): Promise<readonly CloseProblem[]>;
}
export interface SingletonOptions {
  readonly known: KnownSingletons;
  /** Those of a plugin, by its key. */
  readonly settingsOf: (plugin: string) => Settings;
  readonly secrets: PreparedApp["secrets"];
  readonly fakes: readonly SingletonFake[];
  /** It belongs to no request, so an error that comes later must not count for the one that asked first. */
  readonly outsideRequests: <T>(run: () => T) => T;
  readonly show: (error: unknown) => ShownError;
  readonly logOf: (owner: string) => Log;
  readonly measure: Measure;
  /** Hears once of each promise of a `create` that failed. Nobody else may wait for it any more. */
  readonly failed: (singleton: string, error: ShownError) => void;
}

interface Made {
  readonly singleton: SingletonDefinition;
  readonly given: object;
  /** The thing itself, in an object of its own: nobody may wait for a thing that has a function `then`. */
  readonly ready: Promise<{ readonly thing: object }>;
  /** Being too late and the stop can both close it, and that happens once. */
  closed?: Promise<void>;
}

export function makeSingletons({
  known,
  secrets,
  settingsOf,
  fakes,
  outsideRequests,
  show,
  logOf,
  measure,
  failed,
}: SingletonOptions): Singletons {
  const standIns = new Map(fakes.map(({ singleton, given }) => [singleton, given]));
  for (const { name } of [...standIns.keys()].filter((singleton) => known.find("app", singleton) === undefined)) {
    const message = `fake() is for the singleton ${safeText(name)}, and the app does not have it.`;
    throw new ServiceError("service.not_offered", message);
  }
  const current = new Map<SingletonDefinition, Made>();
  /** In the order in which they were made. */
  const open = new Set<Made>();
  /** Those that were too late for whoever asked. Nobody has them, and there can be many while the other program hangs. */
  const late = new Set<Made>();
  let isClosing = false;

  function make(singleton: SingletonDefinition, owner: string): Made {
    const own = owner === "app" ? withoutSettings(secretsOf(singleton, secrets)) : { settings: settingsOf(owner) };
    const given: unknown = singleton.create(Object.assign(own, { log: logOf(owner), measure }));
    if (!(given instanceof Promise)) {
      const thing = checked(singleton, given);
      return { singleton, given: thing, ready: Promise.resolve({ thing }) };
    }
    const ready = given.then((thing) => ({ thing: checked(singleton, thing) }));
    return { singleton, given: inTime(singleton, ready), ready };
  }

  /** The next use tries again. */
  const forget = (made: Made) => {
    if (current.get(made.singleton) === made) {
      current.delete(made.singleton);
    }
  };
  const closeWhenReady = async (made: Made) => {
    const finished = await made.ready.catch(() => undefined);
    try {
      if (finished !== undefined) {
        await made.singleton.close?.(finished.thing);
      }
    } finally {
      late.delete(made);
    }
  };
  const closeOne = (made: Made): Promise<void> => {
    made.closed ??= closeWhenReady(made);
    return made.closed;
  };

  return {
    give(asked, owner = "app") {
      const standIn = owner === "app" ? standIns.get(asked) : undefined;
      const singleton = known.find(owner, asked);
      if (standIn !== undefined || singleton === undefined) {
        return standIn;
      }
      if (isClosing) {
        const message = `The app is stopping, and the singleton ${safeText(singleton.name)} is closed.`;
        throw new ServiceError("service.closed", message);
      }
      const before = current.get(singleton);
      if (before !== undefined) {
        return before.given;
      }
      const made = outsideRequests(() => make(singleton, owner));
      current.set(singleton, made);
      open.add(made);
      made.ready.catch(() => open.delete(made));
      if (made.given instanceof Promise) {
        // So it is never a rejected promise that nobody handles, which would end the app. Too late counts as failed too:
        // nobody gets it then, and it is closed as soon as it is there.
        made.given.catch((error: unknown) => {
          failed(singleton.name, show(error));
          forget(made);
          if (!isClosing && open.delete(made)) {
            late.add(made);
            outsideRequests(() => closeOne(made)).catch((again: unknown) => failed(singleton.name, show(again)));
          }
        });
      }
      return made.given;
    },
    async close(over) {
      isClosing = true;
      const closeAll = (singleton: SingletonDefinition, all: readonly Made[]) =>
        outsideRequests(() => closedInTime(singleton, () => Promise.all(all.map(closeOne)), over, show));
      // All of these together and beside the others, or they would take the time of those that somebody used.
      const lateOnes = Promise.all([...Map.groupBy(late, ({ singleton }) => singleton)].map((one) => closeAll(...one)));
      const problems: (CloseProblem | undefined)[] = [];
      for (const made of [...open].reverse()) {
        problems.push(await closeAll(made.singleton, [made]));
      }
      return [...problems, ...(await lateOnes)].filter((problem) => problem !== undefined);
    },
  };
}

/** Whoever asks for them in the app hears why there are none. They are not shown beside the secrets. */
const withoutSettings = (secrets: Record<string, Secret>) =>
  Object.defineProperty(secrets, "settings", {
    get() {
      throw new TypeError("Only a singleton that a plugin brings has settings. Write secrets for one of the app.");
    },
  });

function secretsOf({ secrets = {} }: SingletonDefinition, found: PreparedApp["secrets"]): Record<string, Secret> {
  return Object.fromEntries(
    Object.entries(secrets).map(([name, reference]) => {
      const outcome = found.get(reference);
      if (!outcome?.ok) {
        throw new TypeError(`The app was prepared without the secret ${safeText(name)}.`);
      }
      return [name, outcome.secret];
    }),
  );
}

function checked({ name }: SingletonDefinition, thing: unknown): object {
  if ((typeof thing === "object" && thing !== null) || typeof thing === "function") {
    return thing;
  }
  const message = `The function create of the singleton ${safeText(name)} returned no object.`;
  throw new ServiceError("service.invalid", message);
}

function inTime({ name }: SingletonDefinition, ready: Made["ready"]): Promise<object> {
  const { promise, resolve, reject } = Promise.withResolvers<object>();
  const timer = setTimeout(() => {
    const message = `The singleton ${safeText(name)} was not ready in time: ${limits.create} milliseconds.`;
    reject(new ServiceError("service.too_slow", message));
  }, limits.create);
  ready.then(({ thing }) => resolve(thing), reject).finally(() => clearTimeout(timer));
  return promise;
}

async function closedInTime(
  { name }: SingletonDefinition,
  close: () => Promise<unknown>,
  over: AbortSignal,
  show: SingletonOptions["show"],
): Promise<CloseProblem | undefined> {
  const problem = (reason: string, where: readonly string[], fix: string): CloseProblem => ({
    code: "service.close_failed",
    message: `The singleton ${safeText(name)} could not be closed.\n${reason}`,
    where: where.length === 0 ? [safeText(name)] : where,
    fix,
  });
  const waits = "find out what its function close waits for.";
  const { promise: late, resolve } = Promise.withResolvers<CloseProblem>();
  const cutOff = () => resolve(problem("The time for the whole stop was over.", [], waits));
  const timer = setTimeout(
    () => resolve(problem(`It had not finished in time: ${limits.close} milliseconds.`, [], waits)),
    limits.close,
  );
  over.addEventListener("abort", cutOff, { once: true });
  if (over.aborted) {
    cutOff();
  }
  const closed = close().then(
    () => undefined,
    (error: unknown) => {
      const { code, at } = show(error);
      const reason = `Its function close gave an error${code === undefined ? "" : ` with the code ${code}`}.`;
      return problem(reason, typeof at === "string" ? [] : at, "correct what stands there.");
    },
  );
  try {
    return await Promise.race([closed, late]);
  } finally {
    clearTimeout(timer);
    over.removeEventListener("abort", cutOff);
  }
}
