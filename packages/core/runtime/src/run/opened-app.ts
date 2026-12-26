// Opens a prepared app for whoever has the password of its database, such as the kit for tests (RFC 33 rules 10 and 53 to 62).
import { randomBytes } from "node:crypto";
import type { Asker } from "@unpublished/access";
import type { Runner } from "@unpublished/actions";
import type { Page } from "@unpublished/contracts";
import { type AddMember, addMember } from "@unpublished/control-plane";
import { makeTokenStore, TokenKeyRing } from "@unpublished/data";
import {
  type Database,
  jobStoreOf,
  keyOf,
  newIdAt,
  openDatabase,
  type Session,
  tokenKeysOf,
} from "@unpublished/database";
import { runDueJobs, type UnfinishedJob } from "@unpublished/jobs";
import { routeKind, signedHeaders } from "@unpublished/routes";
import type { ShownError } from "../observe/observe.ts";
import { type AppParts, type OpenOptions, partsOn, type RunningServices, servicesOf, tablesFor } from "../open/open.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { onlyCompany } from "./companies.ts";
import type { AppClock } from "./open.ts";
import { type FailedCode, whoseCode } from "./reporter.ts";
import { outsideRequests } from "./request-context.ts";
import { signingKeyOf } from "./routes.ts";
import { type AppServer, type ServerReporter, serve } from "./serve.ts";

export interface OpenApp {
  /** Routes are not here: `fetch` calls them at their address. */
  readonly runner: Pick<Runner, "runAction" | "dryRun">;
  /**
   * Gives the ID of the new member, for a test. A role that the app does not have is a `MemberError` that names it, and
   * then there is no member.
   */
  addMember(workspaceId: string, member: Pick<AddMember, "roles" | "name">): Promise<string>;
  /**
   * Answers a question of RFC 27 as an edge would. Which roles count for `asker` is worked out here, and nobody can say it.
   * A refusal is a `DataError`.
   */
  find(request: { readonly workspaceId: string; readonly asker: Asker; readonly question: unknown }): Promise<Page>;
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
  const database = await openDatabase({
    ...options.database,
    keyOf: keyOf(tables),
    ...(app.database?.max !== undefined && { max: app.database.max }),
  });
  try {
    const failed = (name: string, error: ShownError) => options.report({ action: `The singleton ${name}`, error });
    const services = servicesOf(app, { outsideRequests, failed }, options.fakes);
    const timed = options.now === undefined ? database : atTime(database, options.now);
    const parts = partsOn(timed, app, tables, { ...options, services });
    return closing({ ...parts, services }, { database, timed }, app, options);
  } catch (error) {
    await database.close();
    throw error;
  }
}

/** Jobs are due by the time of a session. So in a test it is that of its clock, which stands still. */
function atTime(database: Database, now: () => Date): Database {
  const inTime = (session: Session): Session => ({ ...session, now: async () => now().toISOString() });
  return {
    ...database,
    read: (workspaceId, run, options) => database.read(workspaceId, (session) => run(inTime(session)), options),
    transaction: (workspaceId, run, options) =>
      database.transaction(workspaceId, (session) => run(inTime(session)), options),
  };
}

interface Databases {
  readonly database: Database;
  /** The same, whose sessions go by the clock of the options. */
  readonly timed: Database;
}

/** A request asks the database several times, so the database has to stay open until the request ends. */
function closing(
  { runner, data, finder, services }: AppParts & { readonly services: RunningServices },
  { database, timed }: Databases,
  app: PreparedApp,
  options: OpenOptions,
): OpenApp {
  const { now, newIds, principalsOf } = options;
  const addresses = addressesOf(app, { database, timed }, services, options);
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
    const problems = await services.close(new AbortController().signal).finally(() => database.close());
    if (problems.length > 0) {
      throw new Error(problems.map(({ message }) => message).join("\n"));
    }
  }
  return Object.freeze<OpenApp>({
    runner: Object.freeze<OpenApp["runner"]>({
      runAction: (request) => run(() => runner.runAction(request)),
      dryRun: (request) => run(() => runner.dryRun(request)),
    }),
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
    find: ({ workspaceId, asker, question }) =>
      run(async () => {
        const at = (now?.() ?? new Date()).toISOString();
        const bearers = await data.at(workspaceId, (session) => principalsOf(session, asker));
        // A workspace has no setting for its zone yet.
        return finder.find(database, workspaceId, question, { asker, bearers, now: at, zone: "UTC" });
      }),
    fetch: (request, by) => run(() => addresses.fetch(request, by)),
    settle: (limitMs) => run(() => addresses.settle(limitMs)),
    close() {
      closed ??= closeAll();
      return closed;
    },
  });
}

const randomIds = () => () => newIdAt(new Date());

interface SignedIn {
  readonly user: string;
  readonly member: string;
  readonly workspaceId: string;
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
  { database, timed }: Databases,
  services: RunningServices,
  options: OpenOptions,
): Addresses {
  const { now = () => new Date(), newIds, markKeys = [] } = options;
  const signIns = new Map<string, SignedIn>();
  const secrets = new Map<string, string>(); // By the ID of the member.
  const servers = new Map<string, AppServer>();
  const clock: AppClock = { isRight: true, now, ready: () => undefined };
  // One for all servers. Nothing renews it beside the requests, so it reads again by itself when it is old.
  const tokenKeys = new TokenKeyRing(
    (isFirst) => tokenKeysOf(database, isFirst),
    () => {},
  );
  const tokens = makeTokenStore(database, tokenKeys);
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
    const open = { ...onlyCompany(workspaceId), database: timed, clock, markKeys, tokenKeys, tokens };
    const made = serve(app, open, reporterFor(options), {
      ...{ services, countedAt, inDevelopment: false },
      ...(newIds && { newIds }),
      whoAsks: (others) => async (credentials) => {
        const found = credentials.bearer === undefined ? undefined : signIns.get(credentials.bearer);
        return found?.workspaceId === workspaceId ? { kind: "user", user: found.user } : others(credentials);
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
        ...{ store: jobStoreOf(database, now), jobs: app.jobs, limitMs },
        async run(job, signal, begins) {
          const { runJob } = await serverFor(job.workspaceId);
          await runJob?.(job, signal, begins);
        },
      }),
    async close() {
      for (const { server, end } of servers.values()) {
        await server.stop("now");
        end();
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
  const tell = (names: FailedCode, error: ShownError, what = "") =>
    report({ action: `The ${whoseCode(names)}${what}`, error });
  return {
    failure: (names, error) => tell(names, error),
    notAwaited: ({ error, request: _, refusal: __, ...names }) => tell(names, error, " did not wait for a promise. It"),
    ...{ runsOn() {}, mail() {}, unknownProxy() {}, unknownSender() {}, warnings() {} },
  };
}
