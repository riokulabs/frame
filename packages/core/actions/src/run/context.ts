// The `ctx` of an action, and what it remembers of its errors (RFC 23 rules 29 to 31).
import {
  type ActionContext,
  type AppServices,
  type BeforeContext,
  type Can,
  type CatalogAction,
  type Collection,
  canOfCode,
  type DataAccess,
  makeUse,
  type ReadAccess,
  type RecordValues,
  type RoundingCode,
  type Rounds,
  roundingBy,
  type Seen,
  type ServiceDefinition,
  type Settings,
  safeText,
  safeValue,
  Undeclared,
  type UseService,
} from "@unpublished/contracts";
import { DataError, isWrongQuestion, noteCall, RaisedDataError } from "@unpublished/data";
import { isOfCore } from "../core-actions.ts";
import { type ActionFailure, failureOfData, failureOfDatabase } from "./answer.ts";
import { byName, writtenAs } from "./by-name.ts";
import { findingOf, onlyKnown } from "./methods.ts";

export interface Around {
  readonly action: CatalogAction;
  readonly data: DataAccess;
  /** Answers for those whose rights `data` has. */
  readonly hasRight: Can;
  /** The names of all that there are. */
  readonly collections: readonly string[];
  readonly services: AppServices;
  /** The names of the steps of a collection, such as "issue". */
  readonly stepsOf: (collection: string) => readonly string[];
  readonly settings: Settings;
  readonly now: string;
  readonly newId: () => string;
  /** Runs another action. Its error is a `CallFailed`, unless it is one of the database. */
  readonly run: ActionContext["run"];
  /** Checks a job and keeps it for the end of the action. */
  readonly later: ActionContext["later"];
  /** Keeps an event for the end of the action. */
  readonly emit: ActionContext["emit"];
  /** Hears of a use of `ctx` after its end. Nobody may be waiting for that call. */
  readonly late: (error: Error) => void;
  /** Called for each question to `data`, and for each change of it. */
  readonly asks: (() => void) | undefined;
}

/** An action that the code called did not work. */
export class CallFailed extends Error {
  readonly code: string;
  readonly failure: ActionFailure;

  constructor(failure: ActionFailure) {
    super(failure.message);
    this.code = failure.code;
    this.failure = failure;
  }
}

/** `failure` is what the caller hears, as it was when `ctx` threw the error: code can change the error later. */
export interface ContextError {
  readonly error: unknown;
  readonly failure?: ActionFailure;
}

export interface Context {
  readonly ctx: ActionContext;
  /** The same as `ctx.data`, for a name that is only known when the action runs. */
  collectionOf(name: string): Collection;
  /** Closes `ctx`. Gives its first error, also one that the code caught, and the calls that still run. */
  end(): EndOfContext;
}
export interface EndOfContext {
  readonly first: ContextError | undefined;
  readonly running: readonly string[];
  /** A call of `can` for whose answer nobody waited. */
  readonly forgotten: TypeError | undefined;
}

/** It asks `data` nothing itself. What the other action asks counts there. */
const actionCall = "ctx.run";

export function contextFor(around: Around): Context {
  const { action, data, collections, services, settings, now, newId, run, later, emit, late, asks } = around;
  const watch = watching(action.name, { late, asks }, (error) => firstOf(error, action));
  const open = <T>(value: () => T): T => watch.now(value);
  const collectionFor = (name: string): Collection => {
    const own = () => collectionIn(data, collections, name);
    const make = () => collectionOf(around, name, own, watch);
    return watch.now(() => own() && make(), make);
  };
  const records = byName(collectionFor);
  const rounding = watchedRounding(watch.now);
  const ofCode = canOfCode(around.hasRight);
  const { can } = ofCode;
  const useService = makeUse(services, { data: records, can }, rounding);
  const ctx: ActionContext<string> = {
    get now() {
      return open(() => now);
    },
    get settings() {
      return open(() => settings);
    },
    newId: () => open(newId),
    data: records,
    can,
    log: services.log,
    measure: services.measure,
    use: (asked: unknown) => open(() => usedBy(asked, useService)),
    run: (name, input) =>
      watch.call(actionCall, async () => {
        needs(action, "calls", [name]);
        return run(name, input);
      }),
    emit: (name, record) =>
      watch.now(
        () => {
          needs(action, "emits", [name]);
          if (typeof record !== "string") {
            throw new TypeError(
              `The event ${name} needs the ID of a record. Anybody who hears of it reads the record.`,
            );
          }
          emit(name, record);
        },
        () => {},
      ),
    later: (job, input, options) =>
      watch.now(
        () => later(job, input, options),
        () => {},
      ),
    ...rounding(action.name, action.rounds),
  };
  return {
    ctx: Object.freeze(ctx),
    collectionOf: collectionFor,
    end: () => ({ ...watch.end(), forgotten: ofCode.end() }),
  };
}

export interface AroundHook
  extends Pick<Around, "hasRight" | "collections" | "services" | "settings" | "now" | "late" | "asks"> {
  readonly id: string;
  readonly rounds: Rounds;
  readonly read: ReadAccess;
}

/**
 * The `ctx` of a before hook (RFC 23 rule 20). `end` gives only an error of the database: any other counts if the hook
 * throws it (rule 29).
 */
export function readingContextFor(around: AroundHook) {
  const { id, rounds, read, collections, services, settings, now, late, asks } = around;
  const watch = watching(id, { late, asks }, (error) =>
    failureOfDatabase(error) === undefined ? undefined : { error },
  );
  const refuse = (what: string): never => {
    throw new TypeError(`${id} is a before hook, which only reads. It cannot use ${what}.`);
  };
  const readerOf = (name: string): Collection => {
    const called = (method: string) => `${writtenAs(name)}.${method}`;
    const no = (method: string) => () => watch.call(called(method), async () => refuse(called(method)));
    return onlyKnown({
      get: (record, options) => watch.call(called("get"), async () => read(name).get(record, options)),
      ...findingOf(
        () => read(name),
        (method, work) => watch.call(called(method), work),
      ),
      ...{ create: no("create"), update: no("update"), delete: no("delete"), add: no("add") },
    });
  };
  const records = byName((name) => {
    const make = () => readerOf(name);
    return watch.now(() => collectionIn(readerOf, collections, name), make);
  });
  const rounding = watchedRounding(watch.now);
  const ofCode = canOfCode(around.hasRight);
  const { can } = ofCode;
  const useService = makeUse(services, { data: records, can }, rounding);
  const ctx: BeforeContext<string> & Pick<ActionContext, "run" | "emit" | "later"> = {
    get now() {
      return watch.now(() => now);
    },
    get settings() {
      return watch.now(() => settings);
    },
    data: records,
    can,
    log: services.log,
    measure: services.measure,
    use: (asked: unknown) => watch.now(() => usedBy(asked, useService)),
    run: () => watch.call(actionCall, async () => refuse("ctx.run")),
    emit: () =>
      watch.now(
        () => refuse("ctx.emit"),
        () => {},
      ),
    later: () =>
      watch.now(
        () => refuse("ctx.later"),
        () => {},
      ),
    ...rounding(id, rounds),
  };
  return { ctx: Object.freeze(ctx), end: () => ({ ...watch.end(), forgotten: ofCode.end() }) };
}

/** So a mistake in rounding counts also if the code catches it, and a use after the end is reported. */
const watchedRounding =
  (now: Watch["now"]) =>
  (whose: string, rounds: Rounds): RoundingCode<string> => {
    const { round, divide } = roundingBy(whose, rounds);
    return {
      round: (value, name) => now(() => round(value, name)),
      divide: (value, by, name) => now(() => divide(value, by, name)),
    };
  };

/** By its name, a plugin offers something, which is not possible yet. Everything else has to be a service. */
const usedBy = (asked: unknown, use: UseService): never =>
  typeof asked === "string" ? notYet("ctx.use") : (use(asked as ServiceDefinition) as never);

interface Watch<First = ContextError> {
  /** For what gives its answer at once. `late` does it after the end, where nothing may throw or have an effect. */
  now<T>(work: () => T, late?: () => T): T;
  /** `name` says in a report which call it was. */
  call<T>(name: string, work: () => Promise<T>): Promise<T>;
  end(): { readonly first: First | undefined; readonly running: readonly string[] };
}

/** `name` is that of the action or the hook. `end` gives the first error for which `note` gives something. */
function watching<First>(
  name: string,
  { late, asks }: Pick<Around, "late" | "asks">,
  note: (error: unknown) => First | undefined,
): Watch<First> {
  const running = new Map<symbol, string>();
  let first: First | undefined;
  let hasEnded = false;
  const noted = (error: unknown): unknown => {
    first ??= note(error);
    return error;
  };
  const reportLate = () => late(new Error(`${name} has ended, so its ctx is closed. Write await before each call.`));
  const begin = async <T>(called: string, work: () => Promise<T>): Promise<T> => {
    const call = Symbol(called);
    running.set(call, called);
    const withPlace = noteCall();
    try {
      const value = await work();
      return hasEnded ? await never<T>() : value;
    } catch (error) {
      return hasEnded ? await never<T>() : Promise.reject(noted(withPlace(error)));
    } finally {
      running.delete(call);
    }
  };
  return {
    now(work, afterEnd = work) {
      if (hasEnded) {
        reportLate();
        return afterEnd();
      }
      try {
        return work();
      } catch (error) {
        throw noted(error);
      }
    },
    call(called, work) {
      if (hasEnded) {
        reportLate();
        return never();
      }
      if (called !== actionCall) {
        asks?.();
      }
      const answer = begin(called, work);
      // Whoever waits still gets the error. Without this, a forgotten `await` would be reported twice.
      answer.catch(() => {});
      return answer;
    },
    end() {
      hasEnded = true;
      return { first, running: [...running.values()] };
    },
  };
}

/** For a call after the end of the code. Nobody may be waiting for it, and an error would then only fill the log. */
const never = <T>(): Promise<T> => new Promise(() => {});

/** Code can change an error that it catches, so this is a copy of what counts. */
function firstOf(error: unknown, action: CatalogAction): ContextError {
  if (error instanceof CallFailed) {
    return { error, failure: structuredClone(error.failure) };
  }
  if (error instanceof DataError && error.code === "action.undeclared") {
    return { error: new Undeclared(`${action.name}: ${error.message}`) };
  }
  return error instanceof DataError ? { error: copyOf(error), ...toldOf(error, action) } : { error };
}
const copyOf = ({ code, message, fields, current, stack }: DataError) =>
  Object.assign(new RaisedDataError(code, message, [...fields], structuredClone(current)), { stack });

/** A wrong value is the caller's only where no code stands in between (rule 34). */
const toldOf = (error: DataError, action: CatalogAction): Pick<ContextError, "failure"> =>
  isWrongQuestion(error) && action.source === "code" ? {} : { failure: failureOfData(error, action) };

function notYet(what: string): never {
  throw new Error(`The framework cannot do this yet: ${what}.`);
}

function needs(action: CatalogAction, list: "writes" | "calls" | "emits", names: readonly string[]): void {
  const missing = names.find((name) => !action[list].includes(name));
  if (missing !== undefined) {
    const what = `${list} ${safeText(missing)}, and its definition does not say so`;
    throw new Undeclared(`${action.name} ${what}. Add ${safeValue(missing)} to ${list}.`);
  }
}

/** Anybody may name each collection, and `data` decides what they read. */
function collectionIn(data: (name: string) => Collection, collections: readonly string[], name: string): Collection {
  if (collections.includes(name)) {
    return data(name);
  }
  const names = collections.map(safeValue).join(", ");
  throw new Error(`There is no collection ${safeValue(name)}. These are the collections: ${names}.`);
}

function collectionOf(
  { action, stepsOf, run }: Pick<Around, "action" | "stepsOf" | "run">,
  name: string,
  own: () => Collection,
  { call: watched }: Pick<Watch, "call">,
): Collection {
  /** Those of the core change only by its own actions (RFC 24 rule 42), and no code runs in one of these. */
  const isOwn = isOfCore(action) && action.source === "collection";
  const isChangeable = () => {
    if (name.startsWith("core.") && !isOwn) {
      throw new TypeError(`Only the actions of the core change ${name}.`);
    }
  };
  /** Whoever writes only fields names each of them. */
  const mayChange = (values: RecordValues) => {
    isChangeable();
    if (!action.writes.includes(name)) {
      needs(
        action,
        "writes",
        Object.keys(values).map((field) => `${name}.${field}`),
      );
    }
  };
  const call = <T>(method: string, work: () => Promise<T>) => watched(`${writtenAs(name)}.${method}`, work);
  /** The same as `ctx.run`: its right, its hooks and its restrictions count, and `calls` has to name it. */
  const step = (own: string) => async (id: string, given?: RecordValues, seen?: Seen) =>
    call(own, async () => {
      const whole = `${name}.${own}`;
      needs(action, "calls", [whole]);
      const { version } = await run(whole, { ...given, ...seen, id });
      return { version };
    });
  // Each gets a copy of the values, so that what was checked is what is saved.
  return onlyKnown({
    ...Object.fromEntries(stepsOf(name).map((own) => [own, step(own)])),
    get: (id, options) => call("get", async () => own().get(id, options)),
    ...findingOf(own, call),
    create: (given) =>
      call("create", async () => {
        isChangeable();
        needs(action, "writes", [name]);
        return own().create({ ...given });
      }),
    update: (id, given, seen) =>
      call("update", async () => {
        const values = { ...given };
        mayChange(values);
        return own().update(id, values, seen);
      }),
    delete: (id, seen) =>
      call("delete", async () => {
        isChangeable();
        needs(action, "writes", [name]);
        return own().delete(id, seen);
      }),
    add: (id, given, seen) =>
      call("add", async () => {
        const amounts = { ...given };
        mayChange(amounts);
        return own().add(id, amounts, seen);
      }),
  });
}
