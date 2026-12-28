// Runs the code of a route for one request.
import { AsyncResource } from "node:async_hooks";
import { byName } from "@unpublished/actions";
import {
  type AppServices,
  type AskedChanges,
  type Can,
  type CanOfCode,
  Changes,
  canOfCode,
  type Data,
  eachOf,
  type Failure,
  type Log,
  type Measure,
  makeUse,
  type Page,
  type ReadAccess,
  type ReadCollection,
  type ReceivedRequest,
  RefusedByCode,
  type RouteVisitor,
  roundingBy,
  safeValue,
  type UseService,
  untilCanEnds,
} from "@unpublished/contracts";
import { readingMethods } from "./address.ts";
import { linkToWith, type RouteAnswer, type RouteLinks, RouteRefusal, routeAnswerFrom } from "./answer.ts";
import { checkedAddress, checkedInput, checkedQuery, type InputForm, type QueryPart } from "./input.ts";
import { loadAll } from "./load.ts";
import { isOpenChange } from "./read-route.ts";
import type { FoundRoute } from "./router.ts";
import { type CheckedInputs, type RouteChanges, runChange } from "./run-change.ts";
import type { TakenMessage } from "./signed/signed.ts";

/** A member who was found in the workspace of the request. */
export interface RouteCaller {
  /** They came with a token that may only read. */
  readonly mayOnlyRead: boolean;
  /** Their roles as they are now. */
  roles(): Promise<readonly string[]>;
  /** Nothing for a token: that is a program, and no member who looks at a page. */
  visitor(): Promise<RouteVisitor | undefined>;
  /** The records that they may see. */
  readonly data: ReadAccess;
  /** The records that they may see and that the role of this plugin may see too. */
  heldTo(plugin: string): ReadAccess;
  /** For a route with `writes`. */
  readonly changes: RouteChanges;
}

/** What a route with `runsAs` may read, in place of its caller. */
export interface RoleRights {
  readonly data: ReadAccess;
  /**
   * Why a record that came in is not there. It has to be there for the caller, and for the role where the field says so or
   * where nobody is signed in.
   */
  refusalFor(fields: NamedFields, values: unknown): Promise<Failure | undefined>;
}
type NamedFields = Extract<InputForm, { readonly fields: unknown }>["fields"];

/** What came behind the address. */
export interface ReceivedByRoute extends ReceivedRequest {
  /** In the order of the address, each decoded. */
  readonly query: readonly QueryPart[];
  /** The code of a route begins that is no action, and may do something outside of the app. */
  beginOutside(): void;
  readonly links: RouteLinks;
}
/** Of one request: until its answer is given, or whoever asked is gone. */
export interface RequestLife {
  readonly isOver: boolean;
  /** It is over because its answer is given, and not because whoever asked has left. */
  readonly isAnswered: boolean;
  /** Called when the code of the route asks for records after that. */
  askedLate(): void;
  /** Called when the code gets a promise that never ends, because nobody waits for its answer. So it counts as ended. */
  heldForGood(): void;
}
/** What a route wants its page to hear of, and with whose rights. */
export interface ToListen extends AskedChanges {
  readonly runsAs?: string;
  readonly plugin?: string;
  /**
   * Rejects with a `RouteRefusal` if whoever listens may not call the route any more, or if a record that the request named is
   * no longer there for them. It is asked anew each time, with who they are by then.
   */
  mayStillAsk(now: Pick<RouteRun, "caller" | "asRole">): Promise<void>;
}
export interface RouteRun {
  readonly request: ReceivedByRoute;
  readonly life: RequestLife;
  /** Absent on an open route that does not ask who is signed in. */
  readonly caller?: RouteCaller;
  /** Rejects if the request is for no company that there is. `company` is that of a signed message. */
  readonly asRole: (role: string, company?: string) => Promise<RoleRights>;
  /** What a route for anybody changes, with this role. Rejects if the request is for no company that there is. */
  readonly changesAs?: (role: string) => Promise<RouteChanges>;
  /** A signed message that was taken. Its signature is right, and all that it says is checked. */
  readonly message?: TakenMessage;
  /** Gives the answer that is a stream. Rejects for a question that is refused. Absent in an app without a database. */
  readonly listen?: ((asked: ToListen) => Promise<RouteAnswer>) | undefined;
  /**
   * Answers for the caller, held to the rights of `plugin` too, for a role in place of them, or for nobody where nobody is
   * signed in.
   */
  readonly hasRight: (whose: "caller" | "role" | "nobody", plugin?: string) => Can;
  /** The names of all collections. */
  readonly collections: readonly string[];
  readonly services: AppServices;
}

/** Throws a `RouteRefusal` before any code of the route has run if the caller may not call it, or something that came is wrong. */
export async function runRoute(found: FoundRoute, run: RouteRun): Promise<RouteAnswer> {
  const { route } = found;
  const { caller, request } = run;
  const changes =
    run.message?.changes ?? (route.isOpen ? await openChanges(route, run) : await checkCaller(route, caller));
  const { params, query, body } = run.message?.inputs ?? (await checkedInputs(found, request));
  if (route.action !== undefined && changes !== undefined) {
    const { loads, plugin } = route;
    const services = plugin === undefined ? run.services : run.services.of(plugin);
    return runChange(route, route.action, changes, {
      params,
      query,
      body,
      links: request.links,
      ...(loads && {
        // Its questions belong to the transaction, which ends by itself also if whoever asked is gone.
        load: (records: ReadAccess, can: Can, values: unknown) =>
          loadAll(loads, values, readingWith(records, { ...run, services, life: endless, hasRight: can })),
      }),
    });
  }
  const role = route.runsAs === undefined ? undefined : await run.asRole(route.runsAs, run.message?.company);
  if (role !== undefined) {
    await checkNamed(route, role, { params, query, body });
  }
  const { ofCode, data, can, use, log, measure } = readingOf(route, role, run, mayListen(route));
  const who = route.asksWho ? await caller?.visitor() : undefined;
  if (run.life.isOver) {
    return never(run.life); // Whoever asked was told that nothing had begun.
  }
  if (!readingMethods.includes(route.address.method)) {
    request.beginOutside();
  }
  const { loads } = route;
  const linkTo = linkToWith(request.links);
  const rounding = roundingBy(route.name, route.rounds);
  const given = await orRefusal(async () => {
    const loaded = loads && (await loadAll(loads, params, readingOf(route, role, run)));
    return untilCanEnds(ofCode, () =>
      route.handle(
        Object.freeze({ params, query, body, data, can, use, log, measure, who, linkTo, ...rounding, ...loaded }),
      ),
    );
  });
  const asked = Changes.askedIn(given);
  if (asked !== undefined) {
    return listenTo(asked, found, run, { params, query, body });
  }
  const answer = routeAnswerFrom(given, request.links.before);
  // It is different for each visitor, so nobody else may ever get it from a cache.
  return route.asksWho ? { ...answer, headers: { ...answer.headers, "cache-control": "private, no-store" } } : answer;
}

/** Nothing for an open route that only reads. */
async function openChanges(route: FoundRoute["route"], { changesAs }: RouteRun): Promise<RouteChanges | undefined> {
  if (!isOpenChange(route)) {
    return undefined;
  }
  if (changesAs === undefined || route.runsAs === undefined) {
    throw new TypeError("An open route that saves has a role, and somebody has to give its rights.");
  }
  return changesAs(route.runsAs);
}

/** A page listens with a GET, and somebody has to be there whose rights count. */
const mayListen = ({ isOpen, address }: FoundRoute["route"]): boolean => !isOpen && address.method === "GET";

async function listenTo(
  asked: AskedChanges,
  { route }: FoundRoute,
  { listen }: RouteRun,
  sent: CheckedInputs,
): Promise<RouteAnswer> {
  if (listen === undefined) {
    throw new RouteRefusal({ code: "data.not_found" }); // An app without a database has no records.
  }
  const { runsAs, plugin } = route;
  return listen({
    ...asked,
    ...(runsAs !== undefined && { runsAs }),
    ...(plugin !== undefined && { plugin }),
    async mayStillAsk({ caller, asRole }) {
      await checkCaller(route, caller);
      if (runsAs !== undefined) {
        await checkNamed(route, await asRole(runsAs), sent);
      }
    },
  });
}

/** Throws a `RouteRefusal` for what is wrong. The body can be read only once. */
export async function checkedInputs({ route, parts }: FoundRoute, request: ReceivedByRoute): Promise<CheckedInputs> {
  const params = await checkedAddress(route.params, parts);
  const query = await checkedQuery(route.query, request.query);
  const body = await checkedBody(route, request);
  return { params, query, body };
}

/** Otherwise a caller could name any record, and read through the role what is hidden from them. */
async function checkNamed({ params, query, body }: FoundRoute["route"], role: RoleRights, sent: CheckedInputs) {
  const forms = [
    [params, sent.params],
    [query.form, sent.query],
    [body, sent.body],
  ] as const;
  for (const [form, values] of forms) {
    const refusal = form && "fields" in form ? await role.refusalFor(form.fields, values) : undefined;
    if (refusal !== undefined) {
      throw new RouteRefusal(refusal);
    }
  }
}

type Reading = Omit<RouteRun, "request" | "asRole">;

/**
 * What the code of the route itself gets. That of a plugin is held to the rights of its plugin too, and finds only the
 * services of its plugin. A rule of the app around it is not: it uses `readingFor`.
 */
function readingOf(route: FoundRoute["route"], role: RoleRights | undefined, run: Reading, listens = false) {
  const { plugin, isOpen } = route;
  const hasRight = run.hasRight(role !== undefined ? "role" : isOpen ? "nobody" : "caller", plugin);
  if (plugin === undefined) {
    return readingWith(role?.data ?? (isOpen ? undefined : run.caller?.data), { ...run, hasRight }, listens);
  }
  const data = role?.data ?? (isOpen ? undefined : run.caller?.heldTo(plugin));
  return readingWith(data, { ...run, hasRight, services: run.services.of(plugin) }, listens);
}

/** What code around or in this route can read, and services that can read the same. Each piece of code gets its own. */
export const readingFor = ({ isOpen }: FoundRoute["route"], run: Reading) =>
  readingWith(isOpen ? undefined : run.caller?.data, {
    ...run,
    hasRight: run.hasRight(isOpen ? "nobody" : "caller"),
  });

const endless: RequestLife = { isOver: false, isAnswered: false, askedLate() {}, heldForGood() {} };

/** Without anything to read with, each question is refused. `listens`: the code can hand on changes. No service can. */
export function readingWith(
  read: ReadAccess | undefined,
  {
    collections,
    life,
    services,
    hasRight,
  }: Pick<RouteRun, "collections" | "life" | "services"> & { readonly hasRight: Can },
  listens = false,
): {
  readonly data: object;
  readonly can: Can;
  readonly use: UseService;
  readonly log: Log;
  readonly measure: Measure;
  /** Whoever runs the code looks at its end for calls of `can` that nobody waited for. */
  readonly ofCode: CanOfCode;
} {
  const asked = askedIn(life);
  const reading = (canListen: boolean) =>
    dataOf(collections, (name) => ({
      ...(read ? onlyReading(read(name), asked) : noRecords(asked)()),
      changes: canListen ? changesOf(name) : noChanges,
    }));
  const data = reading(listens);
  const ofCode = canOfCode(asked(async (...given) => hasRight(...given)));
  const { can } = ofCode;
  const use = makeUse(services, { data: (listens ? reading(false) : data) as Data, can });
  const { log, measure } = services;
  return { data, can, use, log, measure, ofCode }; // The type of `use` can also change records. What a route gets cannot.
}

/** What the code gives, or its refusal with its own sentence. */
export async function orRefusal<Value>(code: () => Value | Promise<Value>): Promise<Value> {
  try {
    return await code();
  } catch (error) {
    throw error instanceof RefusedByCode ? new RouteRefusal({ code: "action.refused", message: error.message }) : error;
  }
}

async function checkedBody({ body }: FoundRoute["route"], request: ReceivedByRoute): Promise<unknown> {
  if (body === undefined) {
    if (await request.hasBody()) {
      throw new RouteRefusal({ code: "input.invalid", message: "This address takes no body." });
    }
    return undefined;
  }
  const read = await request.json();
  if ("failure" in read) {
    throw new RouteRefusal(read.failure);
  }
  return checkedInput("body", body, read.value);
}

/** For a token that may only read, a route that may change something does not exist, and neither do the rules around it. */
export const lacksScope = ({ address }: FoundRoute["route"], { mayOnlyRead }: RouteCaller): boolean =>
  mayOnlyRead && !readingMethods.includes(address.method);

/** Throws for whoever may not call the route. For the others, it gives the way to change something. */
export async function checkCaller(route: FoundRoute["route"], caller: RouteCaller | undefined): Promise<RouteChanges> {
  const { roles, action } = route;
  if (caller === undefined) {
    throw new RouteRefusal({ code: "auth.required" });
  }
  if (lacksScope(route, caller)) {
    throw new RouteRefusal({ code: "auth.missing_scope", message: "This token may only read." });
  }
  if (roles !== undefined) {
    const own = await caller.roles();
    if (!roles.some((role) => own.includes(role))) {
      throw new RouteRefusal({ code: "access.denied" });
    }
  }
  const refusal = action === undefined ? undefined : await caller.changes.refusalFor(action);
  if (refusal !== undefined) {
    throw new RouteRefusal(refusal);
  }
  return caller.changes;
}

export function never<Answer>(life: RequestLife): Promise<Answer> {
  life.heldForGood();
  return new Promise(() => {});
}

/**
 * A question to the records, as the code of a route may ask it. After the end of its request, no records come back any more.
 * An error does, if the answer was given: somebody forgot to wait for this question, and only so do they hear of it. If whoever
 * asked has left, nobody waits for anything, and an error would only fill the log.
 */
const askedIn = (life: RequestLife) => {
  // Also a question from elsewhere, such as from a timer of the app, belongs to its request, and so does one that comes too late.
  // Otherwise nobody would know whose it is when it is refused and nobody waits for it, and that ends the app.
  // It remembers what surrounds the code here, as `AsyncLocalStorage.snapshot()` does, which costs ten times as much.
  const inRequest = new AsyncResource("request");
  return <Given extends readonly unknown[], Answer>(ask: (...given: Given) => Promise<Answer>) =>
    (...given: Given): Promise<Answer> =>
      inRequest.runInAsyncScope(() => {
        if (life.isOver) {
          life.askedLate();
          return never(life);
        }
        return ask(...given).then(
          (value) => (life.isOver ? never<Answer>(life) : value),
          (error) => (life.isOver && !life.isAnswered ? never<Answer>(life) : Promise.reject(error)),
        );
      });
};
type AskedIn = ReturnType<typeof askedIn>;

/** For an open route: nobody asks, so there are no rights that could count. */
const noRecords = (asked: AskedIn) => (): ReadCollection => {
  const refuse = asked(async () => {
    const message = "This route is open to anybody, so it reads no records.";
    throw new RouteRefusal({ code: "access.denied", message }, true);
  });
  return {
    get: refuse,
    find: refuse,
    page: refuse,
    each: eachOf(refuse),
    findOne: refuse,
    exists: refuse,
    count: refuse,
    sum: refuse,
    history: refuse,
  };
};

const changesOf =
  (collection: string) =>
  (...given: readonly unknown[]): Changes => {
    if (collection === "core.member") {
      throw new TypeError("Nobody can listen to changes of members. Listen to a collection of the app.");
    }
    const [question] = given;
    if (given.length === 0) {
      return new Changes({ collection });
    }
    const asked = typeof question === "object" && question !== null ? Object.entries(question) : undefined;
    if (asked === undefined || asked.some(([key, value]) => key !== "where" || value === undefined)) {
      // Without this, a filter that was forgotten would mean every record.
      throw new TypeError("changes takes nothing, or an object with where, which has to be there.");
    }
    return new Changes({ collection, ...Object.fromEntries(asked) });
  };
const noChanges = (): never => {
  throw new TypeError(
    "changes works only in the code of a route with GET for members, and never in a service, a load or a rule around a route. Return what it gives as the whole answer.",
  );
};

/** `data.invoice`. It has nothing that could change a record. */
function dataOf(names: readonly string[], collectionOf: (name: string) => ReadCollection): object {
  const known = new Map<string, ReadCollection>();
  return byName((name) => {
    if (!names.includes(name)) {
      const there = names.map(safeValue).join(", ");
      throw new TypeError(`There is no collection ${safeValue(name)}. These are the collections: ${there}.`);
    }
    const collection = known.get(name) ?? collectionOf(name);
    known.set(name, collection);
    return collection;
  });
}

function onlyReading(collection: ReadCollection, asked: AskedIn): ReadCollection {
  const page = asked<Parameters<ReadCollection["page"]>, Page>(async (question, options) =>
    collection.page(question, options),
  );
  return Object.freeze<ReadCollection>({
    get: asked(async (id, given: Parameters<ReadCollection["get"]>[1] & { readonly lock?: unknown } = {}) => {
      const { lock, ...options } = given;
      if (lock) {
        // Left out without a word, the code would take the record for one that nobody else can change.
        throw new TypeError("Only the code of a route with writes can lock a record, and no load does.");
      }
      return collection.get(id, options);
    }),
    find: asked(async (question, options) => collection.find(question, options)),
    page,
    each: eachOf(page),
    findOne: asked(async (values, options) => collection.findOne(values, options)),
    exists: asked(async (values) => collection.exists(values)),
    count: asked(async (...which) => collection.count(...which)),
    sum: asked(async (...which) => collection.sum(...which)),
    history: asked(async (id, options) => collection.history(id, options)),
  });
}
