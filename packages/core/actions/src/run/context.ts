// The `ctx` of an action, and what it remembers of its errors (RFC 23 rules 29 to 31).
import {
  type ActionContext,
  type CatalogAction,
  type Collection,
  type DataAccess,
  type RecordValues,
  type Settings,
  safeText,
} from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { type ActionFailure, failureOfData } from "./answer.ts";

export interface Around {
  readonly action: CatalogAction;
  readonly data: DataAccess;
  readonly settings: Settings;
  readonly now: string;
  readonly newId: () => string;
  /** Hears of a use of `ctx` after its end. Nobody may be waiting for that call. */
  readonly late: (error: Error) => void;
}

/** The definition does not name what the code does. */
export class Undeclared extends Error {}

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

export function contextFor({ action, data, settings, now, newId, late }: Around): Context {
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
    data: collectionsOf(action, data, watch),
    use: () => open(() => notYet("ctx.use")),
    run: (name) => watch.call("ctx.run", async () => notYet("ctx.run", () => needs(action, "calls", [name]))),
    emit: (name) => open(() => notYet("ctx.emit", () => needs(action, "emits", [name]))),
  };
  return { ctx: Object.freeze(ctx), end: watch.end };
}

interface Watch {
  /** For what gives its answer at once. */
  now<T>(work: () => T): T;
  /** `name` says in a report which call it was. */
  call<T>(name: string, work: () => Promise<T>): Promise<T>;
  readonly end: Context["end"];
}

function watching(action: CatalogAction, late: Around["late"]): Watch {
  const running = new Map<symbol, string>();
  let first: ContextError | undefined;
  let hasEnded = false;
  const noted = (error: unknown): unknown => {
    first ??= error instanceof DataError ? { error: copyOf(error), failure: failureOfData(error, action) } : { error };
    return error;
  };
  const refuseLate = () => {
    if (hasEnded) {
      const error = new Error(`${action.name} has ended, so its ctx is closed. Write await before each call.`);
      late(error);
      throw error;
    }
  };
  const begin = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    refuseLate();
    const call = Symbol(name);
    running.set(call, name);
    try {
      return await work();
    } catch (error) {
      throw noted(error);
    } finally {
      running.delete(call);
    }
  };
  return {
    now(work) {
      refuseLate();
      try {
        return work();
      } catch (error) {
        throw noted(error);
      }
    },
    call(name, work) {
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

const copyOf = ({ code, message, fields }: DataError) => new DataError(code, message, [...fields]);

/** `check` comes first, so that a mistake in the definition is not hidden until the framework can do it. */
function notYet(what: string, check: () => void = () => {}): never {
  check();
  throw new Error(`The framework cannot do this yet: ${what}.`);
}

function needs(action: CatalogAction, list: "writes" | "calls" | "emits", names: readonly string[]): void {
  const missing = names.find((name) => !action[list].includes(name));
  if (missing !== undefined) {
    const what = `${safeText(missing)} under ${list}`;
    throw new Undeclared(`${action.name} does something that its definition does not name: ${what}.`);
  }
}

/** Each collection of `data`. Anybody may read one, and `data` decides what. */
function collectionsOf(action: CatalogAction, data: DataAccess, watch: Watch): DataAccess {
  const known = new Map(Object.keys(data).map((name) => [name, collectionOf(action, name, data, watch)]));
  return new Proxy(Object.freeze(Object.create(null)), {
    get: (_, key) =>
      watch.now(() => {
        if (typeof key !== "string" || key === "then") {
          return undefined; // Somebody prints it or waits for it.
        }
        const collection = known.get(key);
        if (collection === undefined) {
          throw new Error(`There is no collection ${safeText(key)}.`);
        }
        return collection;
      }),
  });
}

function collectionOf(action: CatalogAction, name: string, data: DataAccess, watch: Watch): Collection {
  const own = (): Collection => {
    const collection = data[name];
    if (collection === undefined) {
      throw new Error(`There is no collection ${safeText(name)}.`);
    }
    return collection;
  };
  /** Whoever writes only fields names each of them. */
  const mayChange = (values: RecordValues) => {
    if (!action.writes.includes(name)) {
      needs(
        action,
        "writes",
        Object.keys(values).map((field) => `${name}.${field}`),
      );
    }
  };
  const call = <T>(method: string, work: () => Promise<T>) => watch.call(`ctx.data.${name}.${method}`, work);
  // Each gets a copy of the values, so that what was checked is what is saved.
  return Object.freeze<Collection>({
    get: (id, options) => call("get", async () => own().get(id, options)),
    create: (given) =>
      call("create", async () => {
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
