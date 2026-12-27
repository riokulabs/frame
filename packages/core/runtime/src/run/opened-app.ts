// Opens a prepared app for whoever has the password of its database, such as the kit for tests (RFC 33 rules 10 and 53 to 62).
import { randomBytes } from "node:crypto";
import type { Asker } from "@unpublished/access";
import type { Runner } from "@unpublished/actions";
import { checkList, checkPage, type FoundRecord, type Page } from "@unpublished/contracts";
import { type AddMember, addMember } from "@unpublished/control-plane";
import { makeTokenStore, TokenKeyRing, type TokenStore } from "@unpublished/data";
import {
  addLocalRow,
  type Database,
  jobStoreOf,
  keyOf,
  newIdAt,
  openDatabase,
  scheduleStoreOf,
  tokenKeysOf,
} from "@unpublished/database";
import { runDueJobs, scheduleTimes, type UnfinishedJob } from "@unpublished/jobs";
import { routeKind, signedHeaders } from "@unpublished/routes";
import type { ShownError } from "../observe/observe.ts";
import {
  type AppParts,
  type AppReport,
  type OpenOptions,
  partsOn,
  pastOf,
  type RunningServices,
  servicesOf,
  tablesFor,
} from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { onlyCompany } from "./companies.ts";
import type { AppClock } from "./open.ts";
import { type FailedCode, whoseCode } from "./reporter.ts";
import { outsideRequests } from "./request-context.ts";
import { signingKeyOf } from "./routes.ts";
import { planOf, runsOf } from "./schedules.ts";
import { type AppServer, type ServerReporter, serve } from "./serve.ts";

interface AskedOfApp {
  readonly workspaceId: string;
  readonly asker: Asker;
  readonly question: object;
}
export interface OpenApp {
  /** Routes are not here: `fetch` calls them at their address. */
  readonly runner: Pick<Runner, "runAction" | "dryRun">;
  /** The company has its work at fixed times from now on. Call it before anything else happens there. */
  addWorkspace(workspaceId: string): Promise<void>;
  /**
   * Gives the ID of the new member, for a test. A role that the app does not have is a `MemberError` that names it, and
   * then there is no member.
   */
  addMember(workspaceId: string, member: Pick<AddMember, "roles" | "name">): Promise<string>;
  /**
   * Answers a question of RFC 27. Which roles count for `asker` is worked out here, and nobody can say it. A refusal is a
   * `DataError`. As in the code of an app, it gives every record that fits, or there is an error.
   */
  find(request: AskedOfApp): Promise<readonly FoundRecord[]>;
  /** The same for one page. The question needs a `limit`. */
  page(request: AskedOfApp): Promise<Page>;
  /**
   * Answers a request for an address, as `fetch` of a running app does. Without `member`, nobody is signed in. Only here can
   * a program say who asks: `createApp` and `runApp` have no such way. With `isSigned`, the
   * request is signed first, for the signed route at its address.
   */
  fetch(
    request: Request,
    by: {
      readonly workspaceId: string;
      readonly member?: string;
      readonly from: string;
      readonly isSigned?: boolean;
    },
  ): Promise<Response>;
  /**
   * Runs every job that is due, in all workspaces, one after another. In a running app the worker does it. Here none runs by
   * itself, and what is due goes by `now` of the options.
   */
  settle(limitMs: number): Promise<readonly UnfinishedJob[]>;
  /** Lets every request that runs end, and then closes the database. A later request throws at once. */
  close(): Promise<void>;
}

/** Throws a `DatabaseError` when the database cannot be used. Then nothing stays open. */
export async function openApp(app: PreparedApp, options: OpenOptions): Promise<OpenApp> {
  const tables = tablesFor(app, options.database.engine);
  const past = pastOf(app, options.database.engine);
  const database = await openDatabase({
    ...options.database,
    keyOf: keyOf(tables),
    ...(app.database?.max !== undefined && { max: app.database.max }),
  });
  try {
    const failed = (name: string, error: ShownError) => options.report({ action: `The singleton ${name}`, error });
    const services = servicesOf(
      app,
      { outsideRequests, failed, logged: (entry) => options.logged?.(entry) },
      options.fakes,
    );
    // Nothing renews the keys beside the requests, so they are read again by themselves when they are old.
    const tokenKeys = new TokenKeyRing(
      (isFirst) => tokenKeysOf(database, isFirst),
      () => {},
    );
    const tokens = makeTokenStore(database, tokenKeys);
    const parts = partsOn(database, app, tables, {
      ...{ ...options, services, tokens, ...past },
      ...(options.now && { jobsNow: options.now }),
    });
    return closing({ ...parts, services, tokens, tokenKeys }, database, app, options);
  } catch (error) {
    await database.close();
    throw error;
  }
}

/** A request asks the database several times, so the database has to stay open until the request ends. */
function closing(
  { runner, data, finder, ...rest }: AppParts & ForAddresses,
  database: Database,
  app: PreparedApp,
  options: OpenOptions,
): OpenApp {
  const { now, newIds, principalsOf } = options;
  const ask = async ({ workspaceId, asker, question }: AskedOfApp): Promise<Page> => {
    const at = (now?.() ?? new Date()).toISOString();
    const bearers = await data.at(workspaceId, (session) => principalsOf(session, asker));
    // A workspace has no setting for its zone yet.
    return finder.find(database, workspaceId, question, { asker, bearers, now: at, zone: "UTC", isComplete: true });
  };
  const addresses = addressesOf(app, database, rest, options);
  const atTimes = workAtTimes(app, database, options);
  const running = new Set<Promise<unknown>>();
  let closed: Promise<void> | undefined;
  async function run<T>(begin: () => Promise<T>): Promise<T> {
    if (closed !== undefined) {
      throw new Error("This app is closed, so it takes no more requests. Open it again.");
    }
    const request = begin();
    running.add(request);
    return request.finally(() => running.delete(request));
  }
  /** Also after a problem, or the database of a test would stay. */
  async function closeAll(): Promise<void> {
    await Promise.allSettled(running);
    await addresses.close();
    const problems = await rest.services.close(new AbortController().signal).finally(() => database.close());
    if (problems.length > 0) {
      throw new Error(problems.map(({ message }) => message).join("\n"));
    }
  }
  return Object.freeze<OpenApp>({
    runner: Object.freeze<OpenApp["runner"]>({
      runAction: (request) => run(() => runner.runAction(request)),
      dryRun: (request) => run(() => runner.dryRun(request)),
    }),
    addWorkspace: (workspaceId) => run(() => atTimes.addWorkspace(workspaceId)),
    // Whoever calls this chooses neither the ID nor the time: only the options of `openApp` do.
    addMember: (workspaceId, { roles, name }) =>
      run(async () => {
        const newId = newIds?.(workspaceId) ?? randomIds();
        const [id, commit, user] = [newId(), newId(), newId()];
        const member = await addMember(database, workspaceId, {
          ...{ roles, known: app.roles, user },
          ...(name !== undefined && { name }),
          ...(now && { now: now() }),
          ...(newIds && { id, commit }),
        });
        addresses.signIn({ user, member, workspaceId });
        return member;
      }),
    find: (request) =>
      run(async () => {
        checkList(request.question, "find");
        return (await ask(request)).records;
      }),
    page: (request) =>
      run(async () => {
        checkPage(request.question);
        return ask(request);
      }),
    fetch: (request, by) => run(() => addresses.fetch(request, by)),
    settle: (limitMs) =>
      run(async () => {
        await atTimes.makeRuns();
        return addresses.settle(limitMs);
      }),
    close() {
      closed ??= closeAll();
      return closed;
    },
  });
}

/** By the clock of the test. Nothing at all happens in an app without work at fixed times. */
function workAtTimes(app: PreparedApp, database: Database, { now, newIds }: OpenOptions) {
  const plan = planOf(app, "test");
  const hasAny = plan.schedules.length > 0;
  const store = scheduleStoreOf(database, now);
  const runs = runsOf(app, plan, newIds && ((workspaceId) => newIds(workspaceId)()));
  let decided: Promise<unknown> | undefined;
  return {
    async addWorkspace(workspaceId: string): Promise<void> {
      if (hasAny) {
        decided ??= store.decide(plan, 0).then(() => store.fill(plan, scheduleTimes));
        await decided;
        await addLocalRow(database, workspaceId, scheduleTimes, now);
      }
    },
    async makeRuns(): Promise<void> {
      for (let isMore = hasAny; isMore; ) {
        ({ isMore } = await store.makeRuns(runs));
      }
    },
  };
}

const randomIds = () => () => newIdAt(new Date());

interface SignedIn {
  readonly user: string;
  readonly member: string;
  readonly workspaceId: string;
}
interface ForAddresses {
  readonly services: RunningServices;
  readonly tokens: TokenStore;
  readonly tokenKeys: TokenKeyRing;
}
interface Addresses extends Pick<OpenApp, "fetch" | "settle"> {
  signIn(who: SignedIn): void;
  close(): Promise<void>;
}

/**
 * One server for each workspace, which is the one company of the app there. So each has counts of its own. What is made
 * once is made for all of them.
 *
 * Who asks stands only in the memory of this function. A running app never comes here, so there the same request is one
 * with a token that nobody knows.
 */
function addressesOf(
  app: PreparedApp,
  database: Database,
  { services, tokens, tokenKeys }: ForAddresses,
  options: OpenOptions,
): Addresses {
  const { now = () => new Date(), newIds, markKeys = [] } = options;
  const signIns = new Map<string, SignedIn>();
  const secrets = new Map<string, string>(); // By the ID of the member.
  const servers = new Map<string, AppServer>();
  const clock: AppClock = { isRight: true, now, ready: () => undefined };
  let started: Promise<void> | undefined;
  let latest = Number.NEGATIVE_INFINITY;
  /** Where the clock is set back, no place becomes free. */
  const countedAt = () => {
    latest = Math.max(latest, now().getTime());
    return latest;
  };
  const serverFor = async (workspaceId: string): Promise<AppServer> => {
    started ??= tokenKeys.start();
    await started;
    const known = servers.get(workspaceId);
    if (known !== undefined) {
      return known;
    }
    const open = { ...onlyCompany(workspaceId), database, clock, markKeys, tokenKeys, tokens };
    const made = serve(app, open, reporterFor(options), {
      ...{ services, countedAt, inDevelopment: false },
      ...(options.now && { jobsNow: options.now }),
      ...(newIds && { newIds }),
      whoAsks: (others) => async (credentials) => {
        const found = credentials.bearer === undefined ? undefined : signIns.get(credentials.bearer);
        return found?.workspaceId === workspaceId
          ? { kind: "user", user: found.user, proven: options.membersJustSignedIn === true }
          : others(credentials);
      },
    });
    made.server.running();
    servers.set(workspaceId, made);
    return made;
  };
  return {
    signIn(who) {
      const secret = randomBytes(32).toString("base64url");
      signIns.set(secret, who);
      secrets.set(who.member, secret);
    },
    async fetch(given, { workspaceId, member, from, isSigned = false }) {
      const request = isSigned
        ? await signed(app, given, { now: now(), newId: newIds?.(workspaceId) ?? randomIds() })
        : given;
      const headers = new Headers(request.headers);
      if (member !== undefined) {
        const secret = secrets.get(member);
        if (secret === undefined) {
          throw new TypeError("Only a member that this app has added can ask here.");
        }
        headers.set("authorization", `Bearer ${secret}`);
      }
      const { server } = await serverFor(workspaceId);
      return server.fetch(new Request(request, { headers }), { address: from });
    },
    settle: (limitMs) =>
      runDueJobs({
        ...{ store: jobStoreOf(database, options.now), jobs: app.jobs, limitMs },
        async run(job, signal, begins) {
          const { runJob } = await serverFor(job.workspaceId);
          return runJob?.(job, signal, begins);
        },
      }),
    async close() {
      for (const { server, end, stopLive } of servers.values()) {
        await server.stop("now");
        end();
        await stopLive();
      }
    },
  };
}

/** With the secret that the app has for this route. The kit makes it, so nobody needs the real one. */
async function signed(
  app: PreparedApp,
  request: Request,
  { now, newId }: { readonly now: Date; readonly newId: () => string },
): Promise<Request> {
  const { method, url, headers } = request;
  const { pathname } = new URL(url);
  const found = app.entries.of(routeKind).find(method, pathname.split("/").slice(1).map(decodeURIComponent));
  const route = found !== undefined && "route" in found ? found.route : undefined;
  const key = route && signingKeyOf(route, app.secrets);
  if (route?.signed === undefined || key === undefined) {
    throw new TypeError(`No signed route of the app stands at ${method} ${pathname}.`);
  }
  const body = new Uint8Array(await request.arrayBuffer());
  const message = { headers, body, now: now.getTime(), newId };
  return new Request(url, { method, body, headers: signedHeaders(route.signed.scheme, key, message) });
}

/** Everything goes the way of a failed action, so whoever opens the app hears of it in one place. */
function reporterFor({ report }: OpenOptions): ServerReporter {
  const tell = (names: FailedCode, error: ShownError, what = "", known?: AppReport["known"]) =>
    report({ action: `The ${whoseCode(names)}${what}`, error, ...(known && { known }) });
  return {
    failure: (names, error, known) => tell(names, error, "", known),
    notAwaited: ({ error, request: _, refusal: __, ...names }) => tell(names, error, " did not wait for a promise. It"),
    lookFailed: (error) => report({ action: "The look for changes", error }),
    ...{
      refused() {},
      appLogged() {},
      endedRequest() {},
      unreadable() {},
      requestsBrokenOff() {},
      slowRequest() {},
      moreSlowRequests() {},
      runsOn() {},
      mail() {},
      unknownProxy() {},
      unknownSender() {},
      warnings() {},
    },
  };
}
