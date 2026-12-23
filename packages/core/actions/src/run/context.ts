// The `ctx` of an action, and what it remembers of its errors (RFC 23 rules 29 to 31).
import {
  type ActionContext,
  type CatalogAction,
  type Collection,
  type DataAccess,
  type RecordValues,
  type Settings,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { type ActionFailure, failureOfData } from "./answer.ts";

export interface Around {
  readonly action: CatalogAction;
  readonly data: DataAccess;
  /** The names of all that there are. */
  readonly collections: readonly string[];
  readonly settings: Settings;
  readonly now: string;
  readonly newId: () => string;
  /** Runs another action. Its error is a `CallFailed`, unless it is one of the database. */
  readonly run: ActionContext["run"];
  /** Hears of a use of `ctx` after its end. Nobody may be waiting for that call. */
  readonly late: (error: Error) => void;
}

/** The definition does not name what the code does. */
export class Undeclared extends Error {}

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
  /** Closes `ctx`. Gives its first error, also one that the code caught, and the calls that still run. */
  end(): { readonly first: ContextError | undefined; readonly running: readonly string[] };
}

export function contextFor({ action, data, collections, settings, now, newId, run, late }: Around): Context {
  const watch = watching(action, late);
  const open = <T>(value: () => T): T => watch.now(value);
  const ctx: ActionContext = {
    get now() {
      return open(() => now);
    },
    get settings() {
      return open(() => settings);
    },
    newId: () => open(newId),
    data: (name) => {
      const own = () => collectionIn(data, collections, name);
      const make = () => collectionOf(action, name, own, watch);
      return watch.now(() => own() && make(), make);
    },
    use: () => open(() => notYet("ctx.use")),
    run: (name, input) =>
      watch.call("ctx.run", async () => {
        needs(action, "calls", [name]);
        return run(name, input);
      }),
    emit: (name) =>
      watch.now(
        () => notYet("ctx.emit", () => needs(action, "emits", [name])),
        () => {},
      ),
  };
  return { ctx: Object.freeze(ctx), end: watch.end };
}

interface Watch {
  /** For what gives its answer at once. `late` does it after the end, where nothing may throw or have an effect. */
  now<T>(work: () => T, late?: () => T): T;
  /** `name` says in a report which call it was. */
  call<T>(name: string, work: () => Promise<T>): Promise<T>;
  readonly end: Context["end"];
}

function watching(action: CatalogAction, late: Around["late"]): Watch {
  const running = new Map<symbol, string>();
  let first: ContextError | undefined;
  let hasEnded = false;
  const noted = (error: unknown): unknown => {
    first ??= firstOf(error, action);
    return error;
  };
  const reportLate = () =>
    late(new Error(`${action.name} has ended, so its ctx is closed. Write await before each call.`));
  const begin = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const call = Symbol(name);
    running.set(call, name);
    try {
      const value = await work();
      return hasEnded ? await never<T>() : value;
    } catch (error) {
      return hasEnded ? await never<T>() : Promise.reject(noted(error));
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
    call(name, work) {
      if (hasEnded) {
        reportLate();
        return never();
      }
      const answer = begin(name, work);
      // Whoever waits still gets the error. Without this, a forgotten `await` would end the whole app.
      answer.catch(() => {});
      return answer;
    },
    end() {
      hasEnded = true;
      return { first, running: [...running.values()] };
    },
  };
}

/** For a call after the end of the code. Nobody may be waiting for it, and an error would then end the whole app. */
const never = <T>(): Promise<T> => new Promise(() => {});

/** Code can change an error that it catches, so this is a copy of what counts. */
function firstOf(error: unknown, action: CatalogAction): ContextError {
  if (error instanceof CallFailed) {
    return { error, failure: structuredClone(error.failure) };
  }
  return error instanceof DataError ? { error: copyOf(error), ...toldOf(error, action) } : { error };
}
const copyOf = ({ code, message, fields, current, stack }: DataError) =>
  Object.assign(new DataError(code, message, [...fields], structuredClone(current)), { stack });

/** A wrong value is the caller's only where no code stands in between (rule 34). */
const toldOf = (error: DataError, action: CatalogAction): Pick<ContextError, "failure"> =>
  error.code === "input.invalid" && action.source === "code" ? {} : { failure: failureOfData(error, action) };

/** `check` comes first, so that a mistake in the definition is not hidden until the framework can do it. */
function notYet(what: string, check: () => void = () => {}): never {
  check();
  throw new Error(`The framework cannot do this yet: ${what}.`);
}

function needs(action: CatalogAction, list: "writes" | "calls" | "emits", names: readonly string[]): void {
  const missing = names.find((name) => !action[list].includes(name));
  if (missing !== undefined) {
    const what = `${list} ${safeText(missing)}, and its definition does not say so`;
    throw new Undeclared(`${action.name} ${what}. Add ${safeValue(missing)} to ${list}.`);
  }
}

const methods = ["get", "create", "update", "add"];

/** Code in JavaScript hears of a method that is not there only when it calls it. */
function onlyKnown(collection: Collection): Collection {
  return new Proxy(Object.freeze(collection), {
    get(target, key) {
      // JavaScript itself asks for these two, of anything that is returned or written as JSON.
      if (typeof key === "string" && !(key in target) && key !== "then" && key !== "toJSON") {
        const there = `There are ${methods.slice(0, -1).join(", ")} and ${methods.at(-1)}.`;
        throw new TypeError(`A collection has no ${safeValue(key)}. ${there} Finding and deleting come later.`);
      }
      return Reflect.get(target, key);
    },
  });
}

/** Anybody may name each collection, and `data` decides what they read. */
function collectionIn(data: DataAccess, collections: readonly string[], name: string): Collection {
  if (collections.includes(name)) {
    return data(name);
  }
  const names = collections.map(safeValue).join(", ");
  throw new Error(`There is no collection ${safeValue(name)}. These are the collections: ${names}.`);
}

function collectionOf(action: CatalogAction, name: string, own: () => Collection, watch: Watch): Collection {
  /** Those of the core change only by its own actions (RFC 24 rule 42). */
  const isChangeable = () => {
    if (name.startsWith("core.")) {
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
  const call = <T>(method: string, work: () => Promise<T>) =>
    watch.call(`ctx.data(${safeValue(name)}).${method}`, work);
  // Each gets a copy of the values, so that what was checked is what is saved.
  return onlyKnown({
    get: (id, options) => call("get", async () => own().get(id, options)),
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
    add: (id, given, seen) =>
      call("add", async () => {
        const amounts = { ...given };
        mayChange(amounts);
        return own().add(id, amounts, seen);
      }),
  });
}
