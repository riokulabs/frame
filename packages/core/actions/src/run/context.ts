// The `ctx` of an action (RFC 23), and which of its errors came from the framework.
import type { ActionContext, CatalogAction, Collection, DataAccess, Settings } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { type ActionFailure, failureOfData } from "./answer.ts";

export interface Around {
  readonly action: CatalogAction;
  readonly data: DataAccess;
  readonly settings: Settings;
  readonly now: string;
  readonly newId: () => string;
}

export interface Context {
  readonly ctx: ActionContext;
  /**
   * What the caller hears of an error of `ctx`, as it was when `ctx` threw it. Undefined for any other error: code can
   * make one that looks the same, or change the text of a real one.
   */
  readonly failureOf: (error: unknown) => ActionFailure | undefined;
  /** An error of the database, which `data` has to see as it is: it may lead to another try. */
  readonly isOfDatabase: (error: unknown) => boolean;
}

export function contextFor({ action, data, settings, now, newId }: Around): Context {
  const failures = new WeakMap<object, ActionFailure>();
  const others = new WeakSet<object>();
  const noted = (error: unknown): unknown => {
    if (error instanceof DataError) {
      failures.set(error, failureOfData(error, action));
    } else if (error instanceof Error) {
      others.add(error);
    }
    return error;
  };
  const collections = new Map(
    namedBy(action).map((name) => [name, noting(() => data[name], noted, action.creates.includes(name))]),
  );
  const ctx: ActionContext = {
    ...{ now, settings, newId },
    data: onlyNamed(action, collections),
    use: () => notYet("ctx.use"),
    run: async () => notYet("ctx.run"),
    emit: () => notYet("ctx.emit"),
  };
  return {
    ctx: Object.freeze(ctx),
    failureOf: (error) => (isObject(error) ? failures.get(error) : undefined),
    isOfDatabase: (error) => isObject(error) && others.has(error),
  };
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

function notYet(what: string): never {
  throw new Error(`The framework cannot do this yet: ${what}.`);
}

/** The collections of which `writes` names all or a field. */
const namedBy = ({ creates, changes }: CatalogAction): readonly string[] => [
  ...new Set([
    ...creates,
    ...changes.filter((name) => !creates.includes(name)).map((field) => field.slice(0, field.lastIndexOf("."))),
  ]),
];

/** Notes each error, and passes it on. */
function noting(
  collection: () => Collection | undefined,
  noted: (error: unknown) => unknown,
  mayCreate: boolean,
): Collection {
  const call = async <T>(work: (own: Collection) => Promise<T>): Promise<T> => {
    try {
      const own = collection();
      if (own === undefined) {
        throw new Error("The store does not have this collection.");
      }
      return await work(own);
    } catch (error) {
      throw noted(error);
    }
  };
  return Object.freeze({
    get: (id, options) => call((own) => own.get(id, options)),
    create: (values) =>
      call((own) => {
        if (!mayCreate) {
          throw new Error('The action creates a record, and names only fields of this collection under "writes".');
        }
        return own.create(values);
      }),
    update: (id, values, seen) => call((own) => own.update(id, values, seen)),
    add: (id, amounts, seen) => call((own) => own.add(id, amounts, seen)),
  } satisfies Collection);
}

/** A collection that the action does not name says so, and is not just missing. */
const onlyNamed = ({ name, writes }: CatalogAction, collections: ReadonlyMap<string, Collection>): DataAccess =>
  new Proxy(Object.freeze(Object.create(null)), {
    get(_, key) {
      if (typeof key !== "string" || key === "then") {
        return undefined; // Somebody prints it or waits for it.
      }
      const collection = collections.get(key);
      if (collection === undefined) {
        const names = writes.length === 0 ? "nothing" : writes.join(", ");
        throw new Error(`${name} uses a collection that it does not name under "writes". There it names: ${names}.`);
      }
      return collection;
    },
  });
