// Runs the code of a route for one request.
import { type ReadAccess, type ReadCollection, safeValue } from "@unpublished/contracts";
import { readingMethods } from "./address.ts";
import { type RouteAnswer, RouteRefusal, routeAnswerFrom } from "./answer.ts";
import { addressValuesFrom } from "./params.ts";
import type { FoundRoute } from "./router.ts";

/** A member who was found in the workspace of the request. */
export interface RouteCaller {
  /** They came with a token that may only read. */
  readonly mayOnlyRead: boolean;
  /** Their roles as they are now. */
  roles(): Promise<readonly string[]>;
  /** The records that they may see. */
  readonly data: ReadAccess;
}

interface RouteRun {
  /** Absent on an open route, also if somebody is signed in. */
  readonly caller?: RouteCaller;
  /** The names of all collections. */
  readonly collections: readonly string[];
}

/** Throws a `RouteRefusal` before any code of the route has run if the caller may not call it, or the address is wrong. */
export async function runRoute({ route, parts }: FoundRoute, { caller, collections }: RouteRun): Promise<RouteAnswer> {
  if (!route.isOpen) {
    await checkCaller(route, caller);
  }
  const params = addressValuesFrom(route.params, parts);
  const data = dataOf(collections, route.isOpen || caller === undefined ? noRecords : caller.data);
  return routeAnswerFrom(await route.handle(Object.freeze({ params, data })));
}

async function checkCaller({ address, roles }: FoundRoute["route"], caller: RouteCaller | undefined): Promise<void> {
  if (caller === undefined) {
    throw new RouteRefusal({ code: "auth.required" });
  }
  if (caller.mayOnlyRead && !readingMethods.includes(address.method)) {
    throw new RouteRefusal({ code: "auth.missing_scope", message: "This token may only read." });
  }
  if (roles !== undefined) {
    const own = await caller.roles();
    if (!roles.some((role) => own.includes(role))) {
      throw new RouteRefusal({ code: "access.denied" });
    }
  }
}

/** Whoever waits still gets the error. Without this, a question that nobody waits for would end the whole app when it fails. */
const caught =
  <Given extends readonly unknown[], Answer>(ask: (...given: Given) => Promise<Answer>) =>
  (...given: Given): Promise<Answer> => {
    const answer = ask(...given);
    answer.catch(() => {});
    return answer;
  };

/** For an open route: nobody asks, so there are no rights that could count. */
const noRecords = (): ReadCollection => {
  const refuse = caught(async () => {
    const message = "This route is open to anybody, so it reads no records.";
    throw new RouteRefusal({ code: "access.denied", message }, true);
  });
  return { get: refuse, find: refuse, findOne: refuse, exists: refuse };
};

/** `data.invoice` in place of `data("invoice")`. It has nothing that could change a record. */
function dataOf(names: readonly string[], read: ReadAccess): object {
  const known = new Map<string, ReadCollection>();
  return new Proxy(Object.freeze({}), {
    get(_, name) {
      // JavaScript itself asks for these two, of anything that is returned or written as JSON.
      if (typeof name !== "string" || name === "then" || name === "toJSON") {
        return undefined;
      }
      if (!names.includes(name)) {
        const there = names.map(safeValue).join(", ");
        throw new TypeError(`There is no collection ${safeValue(name)}. These are the collections: ${there}.`);
      }
      const collection = known.get(name) ?? onlyReading(read(name));
      known.set(name, collection);
      return collection;
    },
  });
}

const onlyReading = (collection: ReadCollection): ReadCollection =>
  Object.freeze<ReadCollection>({
    get: caught(async (id, options) =>
      collection.get(id, options && { ...(options.select && { select: options.select }) }),
    ),
    find: caught(async (question, options) => collection.find(question, options)),
    findOne: caught(async (values, options) => collection.findOne(values, options)),
    exists: caught(async (values) => collection.exists(values)),
  });
