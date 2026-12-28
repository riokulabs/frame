// The routes of a running app: what each request for one of them reaches, and what the caller hears if it fails.

import { isDeepStrictEqual } from "node:util";
import type { Access, Asker, Principal } from "@unpublished/access";
import { CallFailed, missingFrom, namesIn, type Runner, readBy } from "@unpublished/actions";
import {
  AmountError,
  type AppServices,
  type Can,
  type EntryProblem,
  eachOf,
  type Failure,
  type ReadAccess,
  type ReadCollection,
  type RouteVisitor,
  safeText,
  safeValue,
} from "@unpublished/contracts";
import {
  type BearersIn,
  DataError,
  fixedWhere,
  heardApart,
  isWrongQuestion,
  type Listener,
  makeRecordStore,
  noteCall,
} from "@unpublished/data";
import { type Session, timeOfNow } from "@unpublished/database";
import {
  type FindRoute,
  RefusedAnswer,
  type RouteCall,
  type RouteMember,
  type RouteOutcome,
  type RouteRequest,
  statusOf,
} from "@unpublished/http";
import {
  aroundKind,
  type FoundRoute,
  isOpenChange,
  type KnownRoute,
  type KnownRule,
  type MessageId,
  makeRequestCounts,
  type RequestLife,
  type RoleRights,
  type RouteCaller,
  type RouteChanges,
  RouteRefusal,
  type RuledRun,
  routeKind,
  runWithRules,
  secretKey,
  type ToListen,
  UnsendableAnswer,
  type WhyNotSigned,
} from "@unpublished/routes";
import { type LiveUpdates, type MayHear, streamHeaders } from "../live/live.ts";
import type { ShownError } from "../observe/observe.ts";
import { pastOf, tablesFor } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import type { Companies } from "./companies.ts";
import { countedAs } from "./counted-caller.ts";
import { failureOf } from "./edge-context.ts";
import { loggedCaller } from "./logged-caller.ts";
import { loggedRoute, shownRoute } from "./logged-route.ts";
import { togetherNow } from "./look.ts";
import type { ServedDatabase } from "./open.ts";
import { asCompany } from "./queues.ts";
import { reached } from "./reached.ts";
import type { KnownCause } from "./reporter.ts";
import { nameCaller, nameRequest, perRequest } from "./request-context.ts";
import { databaseForRequest, type RequestDatabase } from "./request-database.ts";
import { duringRequest, holdForGood, type RunsOn } from "./request-place.ts";

export interface RouteFailure {
  /** As the log names it. */
  readonly route: string;
  /** The rule around it that failed. */
  readonly rule?: string;
  readonly error: ShownError;
  readonly known?: KnownCause;
}
export interface RouteOptions {
  /** Its code still runs 30 seconds after the end of the answer. */
  readonly runsOn: (whose: RunsOn) => void;
  /** Something that its author should know, in development. */
  readonly warn: (warning: EntryProblem) => void;
  readonly show: (error: unknown) => ShownError;
  readonly report: (failure: RouteFailure) => void;
  /** Absent for an app without a database. */
  readonly runner: Runner | undefined;
  /** What `use` finds. */
  readonly services: AppServices;
  /** Absent for an app without a database. */
  readonly live?: LiveUpdates | undefined;
  /** In milliseconds, for limits on requests. Absent: by a counter that nobody can set. */
  readonly countedAt?: (() => number) | undefined;
}

export function findRouteIn(
  app: PreparedApp,
  open: ServedDatabase | undefined,
  options: RouteOptions,
): FindRoute<Asker> {
  const router = app.entries.of(routeKind);
  const { around } = app.entries.of(aroundKind);
  const rulesOf = new Map(router.routes.map((route) => [route, around(route)]));
  const keepingIgnored = onceForEach(options.warn);
  const counts = makeRequestCounts(options.countedAt ?? (() => performance.now()));
  const recordsFor = open === undefined || app.database === undefined ? undefined : recordsOn(app, open);
  const keys = new Map(router.routes.map((route) => [route, signingKeyOf(route, app.secrets)]));
  const collections = [...app.model.collections, ...app.model.core].map(({ name }) => name);
  return (method, path) => {
    const found = router.find(method, path);
    if (found === undefined || "allowed" in found) {
      return found;
    }
    const nameInLog = loggedRoute(found.route, app.app);
    return {
      name: nameInLog,
      isOpen: found.route.isOpen,
      isOpenChange: isOpenChange(found.route),
      asksWho: found.route.asksWho,
      begin: () =>
        callFor(found, {
          // Without a database, an app has no other clock than this computer's.
          async now() {
            await open?.clock.ready();
            return open?.clock.now() ?? new Date();
          },
          ...options,
          access: app,
          collections,
          rules: rulesOf.get(found.route) ?? [],
          keepingIgnored,
          ruleInLog: (rule) => loggedRoute(rule, app.app),
          counts,
          nameInLog,
          nameForCaller: shownRoute(found.route, app.app),
          key: keys.get(found.route),
          records: recordsFor?.(),
          recordsNow: recordsFor,
          workspaces: open?.workspaces ?? "one",
        }),
    };
  };
}

/** The start has looked whether there is one, and whether it can be a key. */
export function signingKeyOf({ plugin, signed }: KnownRoute, secrets: PreparedApp["secrets"]): Uint8Array | undefined {
  const found = signed && secrets.get(secretKey(plugin, signed.secret));
  return found?.ok ? signed?.scheme.keyFrom(found.secret.reveal()) : undefined;
}

const refusedMessage: Readonly<Record<WhyNotSigned, KnownCause>> = {
  missing: {
    what: "refused a message without a signature, or with one of another form",
    fix: "look whether the scheme in signed is the one of this sender. Anybody can send such a message.",
  },
  wrong: {
    what: "refused a message whose signature is wrong",
    fix: "look whether the secret is the one that the sender has. Anybody can send such a message.",
  },
  "too old": {
    what: "refused a message whose signature is right, and more than 5 minutes old or ahead",
    fix: "look whether the clock of this server is right. Otherwise somebody sent an old message again.",
  },
};
export const lateCause: KnownCause = {
  what: "asked for records after its answer, so nothing came back",
  fix: "write await before each question to data. Never keep data for another request.",
};
const readsWithoutRights: KnownCause = {
  what: "is open to anybody and asked for records, but nobody's rights count there",
  fix: "add runsAs with a role that may read them, or let only members in.",
};

/** Otherwise each request would say it again. */
function onceForEach(warn: RouteOptions["warn"]): RuledRun["keepingIgnored"] {
  const known = new Set<KnownRule>();
  return (rule) => {
    if (!known.has(rule)) {
      known.add(rule);
      warn({
        code: "around.cache_ignored",
        message: `The rule around ${safeValue(rule.name)} says how long an answer may be kept. That counts only for open routes that do not ask who is signed in.`,
        where: [safeText(rule.file)],
        fix: "say it in the route itself, with reply and its headers, if everybody who can call it may get the same answer.",
      });
    }
  };
}

/** What one request reaches in the database. */
export interface RequestRecords extends RequestDatabase {
  readonly store: ReturnType<typeof makeRecordStore>;
}
/** With what else a look at a listener needs. */
export interface LookRecords extends RequestRecords {
  readonly place: Pick<Parameters<typeof heardApart>[1], "model" | "tables" | "access">;
}

export function recordsOn(app: PreparedApp, { database, clock, markKeys }: ServedDatabase): () => LookRecords {
  const { model, actions } = app;
  const options = {
    model,
    tables: tablesFor(app, database.engine),
    access: app,
    catalog: actions.catalog,
    ...pastOf(app, database.engine),
    markKeys,
    now: () => clock.now(),
  };
  return perRequest((signal) => {
    const request = databaseForRequest(database, signal);
    const store = makeRecordStore(request.database, options);
    return { ...request, store: { ...store, missing: missingTogether(store) }, place: options };
  });
}

/** In a look, the records that all listeners named are looked up at once. */
const missingTogether =
  ({ missing }: RequestRecords["store"]): RequestRecords["store"]["missing"] =>
  async (workspaceId, named) => {
    const together = togetherNow();
    if (together === undefined || named.length === 0) {
      return missing(workspaceId, named);
    }
    const each = async (all: readonly (typeof named)[]) => {
      const gone = new Set(await missing(workspaceId, all.flat()));
      let before = 0;
      return all.map((own) => {
        const from = before;
        before += own.length;
        return [...own.keys()].filter((index) => gone.has(from + index));
      });
    };
    return together.ask(`named in ${workspaceId}`, named, each, Number.POSITIVE_INFINITY);
  };

interface CallOptions extends RouteOptions, Pick<RuledRun, "rules" | "keepingIgnored" | "counts"> {
  readonly ruleInLog: (rule: KnownRule) => string;
  readonly access: Pick<Access, "hasRight">;
  readonly collections: readonly string[];
  readonly now: () => Promise<Date>;
  readonly nameInLog: string;
  readonly nameForCaller: string | undefined;
  /** For signed messages. */
  readonly key: Uint8Array | undefined;
  /** Absent for an app without a database. It has no members, so only open routes get as far as this. */
  readonly records: LookRecords | undefined;
  /** Those of the look that runs. */
  readonly recordsNow: (() => LookRecords) | undefined;
  readonly workspaces: Companies["workspaces"];
}

function callFor(found: FoundRoute, options: CallOptions): RouteCall<Asker> {
  const { collections, services, rules, keepingIgnored, counts, ruleInLog, nameInLog, records, runner } = options;
  const { show, report, key, runsOn, now, workspaces, nameForCaller } = options;
  let ended: "answered" | "left" | undefined;
  let isReported = false;
  const life: RequestLife = {
    get isOver() {
      return ended !== undefined;
    },
    get isAnswered() {
      return ended === "answered";
    },
    heldForGood: holdForGood,
    askedLate() {
      // Whoever left could not wait until all questions were asked. That is no mistake of the author.
      if (ended === "answered" && !isReported) {
        isReported = true;
        report({ route: nameInLog, error: show(new Error("asked late")), known: lateCause });
      }
    },
  };
  return {
    memberOf: async (user, workspaceId) => records?.memberOf(user, workspaceId),
    async answer(request, member): Promise<RouteOutcome> {
      nameRequest({ route: nameInLog });
      if (member !== undefined) {
        nameCaller(member.workspaceId, loggedCaller(member.asker));
      }
      // `http` begins no action any more for whoever has left, and never answers this.
      const runUntilLeft: RouteRequest["run"] = (action, begin) => {
        if (ended === "left") {
          holdForGood();
        }
        return request.run(action, begin);
      };
      let company: string | undefined;
      const sent: RouteRequest = {
        ...request,
        run: runUntilLeft,
        async workspace(id) {
          const found = await request.workspace(id);
          company = found.ok ? found.name : company;
          return found;
        },
        // That of a signed message is known only once it was looked for.
        links: { before: request.links.before, linkTo: (path) => request.links.linkTo(path, company) },
      };
      const caller = member &&
        records &&
        runner && {
          ...callerOf(member, records),
          changes: changesOf(runner, member, records, sent),
        };
      let moment: Date;
      try {
        moment = await now();
      } catch (error) {
        return { failure: whatFailed(error).failure };
      }
      const run = () =>
        runWithRules(found, {
          request: sent,
          life,
          hasRight: (whose, plugin) =>
            whose === "caller"
              ? rightsOfCaller(options.access, { member, records, plugin })
              : rightsOfBearers(options.access, async () => (whose === "role" ? someRole : [])),
          collections,
          services,
          rules,
          keepingIgnored,
          counts,
          who: () => countedAs(member?.asker, () => request.sender()),
          ...(caller && {
            caller,
            workspace: member.workspaceId,
            listen: listenFor({ ...options, member, records, request: sent }),
          }),
          changesAs: (role) =>
            changesOfAnybody(role, { runner, records, request: sent, warn: options.warn, route: found.route }),
          asRole: (role, company) =>
            rightsOf(role, { records, request: sent, company, ...(!found.route.isOpen && { member }) }),
          ...(key && {
            messages: messageContextFor(found, key, { records, request: sent, runner, moment, workspaces }),
          }),
          messageRefused: (why) =>
            report({ route: nameInLog, error: show(new Error("refused")), known: refusedMessage[why] }),
          now: moment.toISOString(),
          statusOf: (code) => statusOf(code).status,
          failed(error, rule) {
            const { failure, isFault, known } = whatFailed(error, nameForCaller);
            if (isFault && !records?.isBecauseLeft(error)) {
              const name = rule && { rule: ruleInLog(rule) };
              report({ route: nameInLog, ...name, error: show(error), ...(known && { known }) });
            }
            // The role may know more than the caller, as in an action with one. The message could name what is hidden from them.
            const isOfRole = found.route.runsAs !== undefined && rule === undefined && error instanceof DataError;
            return isOfRole ? { code: failure.code } : failure;
          },
        });
      return duringRequest(run, () => runsOn({ route: nameInLog }));
    },
    failed(error) {
      report({ route: nameInLog, error: show(error), ...(error instanceof RefusedAnswer && { known: error }) });
    },
    end(how) {
      ended ??= how;
      void records?.end();
    },
  };
}

interface ListenFor extends Pick<CallOptions, "live" | "recordsNow" | "now" | "nameInLog" | "show" | "report"> {
  readonly member: RouteMember<Asker>;
  readonly request: RouteRequest;
  readonly records: LookRecords;
}
const mayTryAgain: ReadonlySet<string> = new Set(["system.busy", "workspace.unavailable", "data.query_too_slow"]);

/** The answer of a route that hands on changes. */
function listenFor({ live, recordsNow, now, nameInLog, show, report, member, request, records }: ListenFor) {
  return async (asked: ToListen) => {
    if (live === undefined || recordsNow === undefined || member.now === undefined) {
      throw new TypeError("Only a route for members can answer with changes, in an app with a database.");
    }
    const { workspaceId, asker, now: memberNow } = member;
    const { collection: from } = asked;
    const where = asked.where === undefined ? undefined : fixedWhere(records.place.model, from, asked.where);
    const hear = async (its: LookRecords, whose: Asker, { changes, known }: Pick<Listener, "changes" | "known">) => {
      const bearers = bearersFor(asked, await its.lookUp(whose, workspaceId));
      const each = async (all: readonly Listener[]) => {
        const at = { ...its.place, now: (await now()).toISOString() };
        return heardApart((run) => its.database.read(workspaceId, run), at, all);
      };
      const listener = { from, bearers, changes, ...(known && { known }), ...(where !== undefined && { where }) };
      const together = togetherNow();
      const answer = together
        ? await together.ask("changes", listener, each, Number.POSITIVE_INFINITY)
        : (await each([listener]))[0];
      if (answer === undefined) {
        throw new TypeError("There is no answer for this listener.");
      }
      return answer;
    };
    /** In a look. All of it as for a request, with what counts by now. */
    const look = async (which: Pick<Listener, "changes" | "known">): Promise<MayHear> => {
      const its = recordsNow();
      const found = await memberNow((user, company) => its.memberOf(user, company));
      if ("failure" in found) {
        throw new RouteRefusal(found.failure);
      }
      if (found.member.workspaceId !== workspaceId || !isDeepStrictEqual(found.member.asker, asker)) {
        throw new RouteRefusal({ code: "auth.required" });
      }
      await asked.mayStillAsk({
        caller: { ...callerOf(found.member, its), changes: noChanges },
        asRole: (role) => rightsOf(role, { records: its, request, member: found.member }),
      });
      const answer = await hear(its, found.member.asker, which);
      if ("heard" in answer) {
        return { says: "yes", ...answer };
      }
      if (whatFailed(answer.error).failure.code === "data.query_too_slow") {
        return { says: "slow" };
      }
      throw answer.error;
    };
    // Before the first byte. It is refused as by `find`, with the same status.
    const first = await reached(hear(records, asker, { changes: [] }));
    if ("error" in first) {
      throw first.error;
    }
    await records.renew(); // The stream needs no connection.
    const body = live.open(workspaceId, {
      ask: (changes, known) =>
        reached(look({ changes, known })).catch((error: unknown): MayHear => {
          const { failure, isFault } = whatFailed(error);
          if (isFault) {
            throw error;
          }
          return { says: mayTryAgain.has(failure.code) ? "unknown" : "no" };
        }),
      route: nameInLog,
      failed: (error) => report({ route: nameInLog, error: show(error) }),
    });
    return { status: 200, headers: streamHeaders, body };
  };
}

/** Whose rights count for `data` in this route. */
function bearersFor({ runsAs, plugin }: ToListen, asking: readonly Principal[]): readonly Principal[] {
  if (runsAs !== undefined) {
    return [{ kind: "system", roles: [runsAs] }];
  }
  return plugin === undefined ? asking : withPlugin(plugin, asking);
}

const changesNothing = (): never => {
  throw new TypeError("A look at a listener changes nothing.");
};
/** For a GET. */
const noChanges: RouteChanges = {
  ...{ refusalFor: changesNothing, run: changesNothing, savedFor: changesNothing, check: changesNothing },
  ...{ isRepeatable: false, keepsStatusAlone: false },
};

interface Failed {
  /** What the caller hears. */
  readonly failure: Failure;
  /** The author of the route has to change something, so the log says it. */
  readonly isFault: boolean;
  readonly known?: KnownCause;
}

/** The code that the caller would have heard, had the code waited for it. Without one, it is a mistake in the code. */
export function refusalIn(error: unknown): string | undefined {
  if (error instanceof CallFailed) {
    return error.code;
  }
  const { failure, isFault } = whatFailed(error);
  return isFault ? undefined : failure.code;
}

/** `route` is its method and address, for the caller. Absent where nobody hears it, or if its author put a secret into it. */
export function whatFailed(error: unknown, route?: string): Failed {
  if (error instanceof RouteRefusal) {
    const { failure, isFaultOfRoute } = error;
    return { failure, isFault: isFaultOfRoute, ...(isFaultOfRoute && { known: readsWithoutRights }) };
  }
  if (error instanceof UnsendableAnswer || error instanceof RefusedAnswer) {
    return { failure: { code: "system.unexpected" }, isFault: true, known: error };
  }
  if (error instanceof AmountError) {
    // The log names the place. The caller hears no amount and no field, which they may not be allowed to read.
    const what =
      error.code === "decimal.rounding_needed"
        ? "calculated an amount with more decimal places than there can be"
        : "calculated with amounts in different currencies";
    const message = `${route ?? "This route"} ${what}. Tell the operator the number of this request.`;
    return { failure: { code: error.code, message }, isFault: true };
  }
  const failure = isWrongQuestion(error) ? undefined : failureOf(error);
  return { failure: failure ?? { code: "system.unexpected" }, isFault: failure === undefined };
}

/** The way to the action of a route: with the same steps and the same rights as for any other. */
function changesOf(
  runner: Runner,
  { workspaceId, asker }: RouteMember<Asker>,
  records: RequestRecords,
  { repeatKey, check, run }: Pick<RouteRequest, "repeatKey" | "check" | "run">,
  once?: MessageId,
): RouteChanges {
  const from = { workspaceId, asker, cause: "request", ...(once && { once: once.keptFor }) } as const;
  const key = once?.id ?? repeatKey;
  // The right, the key and the named records are asked for in the transaction that the request has already.
  const before = records.beforehand(records.store, { workspaceId, asker });
  return {
    refusalFor: (action) => runner.refusalFor({ ...from, action }, before),
    run: (action, input, change) =>
      run(action, () => runner.runRoute({ ...from, action, input, ...(key !== undefined && { key }) }, change, before)),
    async savedFor(action, input) {
      const saved = await runner.savedFor({ ...from, action, input, ...(key !== undefined && { key }) }, before);
      // As at every repeat: whoever is broken off after this must not hear that nothing was saved.
      return saved?.ok ? run(action, async () => saved) : saved;
    },
    isRepeatable: key !== undefined,
    keepsStatusAlone: once !== undefined,
    check,
  };
}

/** The form of `crypto.randomUUID()`. */
const madeByChance = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
/** In characters. Otherwise strangers could fill the table of the repeat keys. */
const longestKept = 10_000;

interface AnybodyIn extends Pick<RouteOptions, "runner" | "warn"> {
  readonly records: RequestRecords | undefined;
  readonly request: RouteRequest;
  readonly route: KnownRoute;
}
/** For an open route that saves. Nobody knows who asks, so all of them are one caller, and none hears of another. */
async function changesOfAnybody(
  role: string,
  { runner, records, request, route, warn }: AnybodyIn,
): Promise<RouteChanges> {
  if (runner === undefined || records === undefined) {
    throw new RouteRefusal({ code: "data.not_found" }); // An app without a database has no records.
  }
  const workspaceId = await companyIn(request);
  const changes = changesOf(runner, { workspaceId, asker: { kind: "system", role } }, records, request);
  return {
    ...changes,
    longestKept,
    async run(action, input, change) {
      const { repeatKey } = request;
      if (repeatKey !== undefined && !madeByChance.test(repeatKey)) {
        // With a key that somebody can work out, they would get the answer of whoever sent it first.
        const message = "Idempotency-Key has to be a random one, as crypto.randomUUID() gives it.";
        throw new RouteRefusal({ code: "request.invalid", message });
      }
      const answer = await changes.run(action, input, change);
      if (answer.ok || answer.code !== "data.conflict") {
        return answer;
      }
      // It would say who is there already, such as on the list of a newsletter.
      warn({
        code: answer.code,
        message: `The route ${safeText(route.name)} could not save: ${answer.message}${answer.fields === undefined ? "" : ` Fields: ${answer.fields.map(safeText).join(", ")}.`} Whoever sent it hears only that it was refused.`,
        where: [safeText(route.file)],
        fix: "look first whether the value is there, give both the same answer, and say the truth in a mail.",
      });
      return { ok: false, code: "action.refused", message: "This was not saved." };
    },
  };
}

/**
 * The one that the request names. With `id`, which a signed message gave, both have to agree. An unknown one looks like a
 * record that is not there.
 */
async function companyIn(request: Pick<RouteRequest, "workspace">, id?: string): Promise<string> {
  const named = await request.workspace(id);
  if (!named.ok) {
    throw new RouteRefusal({ code: named.code === "workspace.not_found" ? "data.not_found" : named.code });
  }
  return named.workspaceId;
}

interface MessageContextIn {
  readonly records: RequestRecords | undefined;
  readonly request: RouteRequest;
  readonly runner: Runner | undefined;
  readonly moment: Date;
  readonly workspaces: Companies["workspaces"];
}
function messageContextFor(
  { route }: FoundRoute,
  key: Uint8Array,
  { records, request, runner, moment, workspaces }: MessageContextIn,
) {
  return {
    ...{ key, now: moment.getTime() },
    async companyOf(id?: string) {
      // The address is not signed, so it never says for which of many companies a message is.
      if (id === undefined && (records === undefined || workspaces === "many")) {
        return undefined;
      }
      return asCompany(() => companyIn(request, id));
    },
    changesIn(workspaceId: string, once: MessageId | undefined): RouteChanges {
      if (runner === undefined || records === undefined || route.runsAs === undefined) {
        throw new TypeError("A route that changes records has a role, and its app a database.");
      }
      const asker = { kind: "system", role: route.runsAs } as const;
      const { repeatKey: _, ...sent } = request; // Whoever sends a message has no keys of a member.
      return changesOf(runner, { workspaceId, asker }, records, sent, once);
    },
  };
}

interface RoleIn {
  readonly records: RequestRecords | undefined;
  readonly request: Pick<RouteRequest, "workspace">;
  /** The one of a signed message. */
  readonly company?: string | undefined;
  /** Whoever calls a route for members. Of an open one, who is signed in gives no rights. */
  readonly member?: RouteMember<Asker> | undefined;
}
async function rightsOf(role: string, { records, request, member, company }: RoleIn): Promise<RoleRights> {
  if (records === undefined) {
    throw new RouteRefusal({ code: "data.not_found" }); // An app without a database has no records.
  }
  const workspaceId = member?.workspaceId ?? company ?? (await companyIn(request));
  const ofRole = [{ kind: "system", roles: [role] }] as const;
  return {
    data: readingAs({ workspaceId, bearers: async () => ofRole, asker: member?.asker }, records),
    async refusalFor(input, values) {
      const names = namesIn({ input }, values as Parameters<typeof namesIn>[1]);
      if (names.length === 0) {
        return undefined;
      }
      const asking = member ? await records.lookUp(member.asker, workspaceId) : ofRole;
      return reached(missingFrom(records.store, workspaceId, names, readBy(names, { runsAs: role }, asking)));
    },
  };
}

interface ReadingFor {
  readonly workspaceId: string;
  readonly bearers: BearersIn;
  /** Nobody on an open route. */
  readonly asker: Asker | undefined;
}
/**
 * What these may read, in one workspace. `through` decides what the code hears if the database does not answer. Whoever
 * sent a request hears that of `reached`.
 */
export function readingAs(
  { workspaceId, bearers, asker }: ReadingFor,
  records: RequestRecords,
  through: <T>(work: Promise<T>) => Promise<T> = reached,
): ReadAccess {
  const ask = async <T>(name: string, question: (collection: ReadCollection) => Promise<T>): Promise<T> => {
    const withPlace = noteCall();
    timeOfNow()?.asks();
    try {
      return await through(question(records.store.read(workspaceId, bearers, asker)(name)));
    } catch (error) {
      throw withPlace(error);
    }
  };
  const collectionOf = (name: string): ReadCollection => {
    const page: ReadCollection["page"] = (question, options) =>
      ask(name, (collection) => collection.page(question, options));
    return {
      get: (id, options) => ask(name, (collection) => collection.get(id, options)),
      find: (question, options) => ask(name, (collection) => collection.find(question, options)),
      page,
      each: eachOf(page),
      findOne: (values, options) => ask(name, (collection) => collection.findOne(values, options)),
      exists: (values) => ask(name, (collection) => collection.exists(values)),
      count: (...which) => ask(name, (collection) => collection.count(...which)),
      sum: (...which) => ask(name, (collection) => collection.sum(...which)),
      history: (id, options) => ask(name, (collection) => collection.history(id, options)),
    };
  };
  return collectionOf as ReadAccess;
}

/** What `can` says in code that has the rights of these. */
export const rightsOfBearers =
  ({ hasRight }: Pick<Access, "hasRight">, bearers: () => Promise<readonly Principal[]>, mayOnlyRead = false): Can =>
  async (...asked) =>
    hasRight(await bearers(), { asked, mayOnlyRead });
/** `can` has no answer for a role, whichever it is. */
const someRole: readonly Principal[] = [{ kind: "system", roles: [] }];

interface CallerIn {
  readonly member: Pick<RouteMember<Asker>, "workspaceId" | "asker"> | undefined;
  readonly records: Pick<RequestRecords, "lookUp"> | undefined;
  readonly plugin?: string | undefined;
}
/** Those that `data` has too: asked in the same transaction, and with the plugin whose code it is. */
export function rightsOfCaller(access: Pick<Access, "hasRight">, { member, records, plugin }: CallerIn): Can {
  if (member === undefined || records === undefined) {
    return rightsOfBearers(access, async () => []);
  }
  const { asker, workspaceId } = member;
  const bearers = async () => {
    const asking = await records.lookUp(asker, workspaceId);
    return plugin === undefined ? asking : withPlugin(plugin, asking);
  };
  return rightsOfBearers(access, bearers, mayOnlyRead(asker));
}
const mayOnlyRead = (asker: Asker): boolean => asker.kind === "token" && asker.scope !== "everything";

/** The rights of whoever asks, and those of the plugin too. */
const heldBy =
  (plugin: string, asking: BearersIn): BearersIn =>
    Object.assign(async (session: Session) => withPlugin(plugin, await asking(session)), {
      guessed(session: Session) {
        const found = asking.guessed?.(session);
        return found && { ...found, bearers: withPlugin(plugin, found.bearers) };
      },
    });
/** Nobody is left if the member was removed or the token stopped meanwhile. The plugin alone would read more than they may. */
const withPlugin = (plugin: string, asking: readonly Principal[]): readonly Principal[] =>
  asking.length === 0 ? [] : [...asking, { kind: "system", roles: [`${plugin}.system`] }];

function callerOf({ workspaceId, asker }: RouteMember<Asker>, records: RequestRecords): Omit<RouteCaller, "changes"> {
  const bearers = records.bearersOf(asker);
  return {
    mayOnlyRead: mayOnlyRead(asker),
    // Agents and services cannot call a route yet, so nobody else has roles here.
    async roles() {
      const found = await records.lookUp(asker, workspaceId);
      return found.flatMap((one) => (one.kind === "member" ? one.roles : []));
    },
    visitor: async () =>
      asker.kind === "member" ? reached(visitorIn(records.database, workspaceId, asker.member)) : undefined,
    data: readingAs({ workspaceId, bearers, asker }, records),
    heldTo(plugin) {
      // A record fits only if each of them may see it.
      return readingAs({ workspaceId, bearers: heldBy(plugin, bearers), asker }, records);
    },
  };
}

/** Their own name is shown to them alone, so no right to read members is needed. */
const visitorIn = (database: RequestRecords["database"], workspaceId: string, member: string) =>
  database.read(workspaceId, async ({ build, rows }): Promise<RouteVisitor> => {
    const query = build
      .selectFrom("sys_member")
      .select("name")
      .where("workspace_id", "=", workspaceId)
      .where("id", "=", member);
    const [{ name } = { name: null }] = await rows(query, { name: "text" });
    return { id: member, ...(name !== null && { name }) };
  });
