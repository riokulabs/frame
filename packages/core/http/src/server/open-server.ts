// The server of an app: listens, checks each request, and hands on what passed (RFC 36 rules 1 to 6, 12 and 36).
import type { Server } from "node:http";
import type { Socket } from "node:net";
import type { TraceLink } from "@unpublished/contracts";
import { type AccountMail, type Accounts, makeSigningIn, type SeenMember } from "../accounts/accounts.ts";
import {
  ConnectionExchange,
  type Exchange,
  linksFor,
  problemOf,
  type WhyRefused,
  withReason,
} from "../answer/answer.ts";
import {
  type Checked,
  type FindRoute,
  makeFirstChecks,
  makeMeantWorkspace,
  makeNamedWorkspace,
  namesIn,
  sitesOf,
  type WhoAsks,
  type WorkspaceMismatch,
  type WorkspaceWays,
} from "../checks/checks.ts";
import { makeCountedSender, proxiesOf, watchProxies } from "../request/request.ts";
import { type LinkSecrets, makeIsStranger, makeLink, ownNames, startPage, withPort } from "../try-out/try-out.ts";
import { type EndedRequest, makeAskedFor } from "./asked-for.ts";
import { type Answered, type CallOptions, type Edge, type EdgeFault, isGone, makeCallEdge } from "./call-edge.ts";
import { callRoute } from "./call-route.ts";
import { makeTurns } from "./connection-turns.ts";
import { makeFetch, type RequestFrom } from "./fetch.ts";
import { type ListenProblem, listen } from "./listen.ts";
import { type AppListener, makeListener } from "./listener.ts";
import { makeHasAddress } from "./own-address.ts";
import { type BrokenOff, newRequestNumber, type RunningRequest, RunningRequests } from "./running-requests.ts";
import { type How, makeStop, stopLimits } from "./stop.ts";
import { traceLinkIn } from "./trace-link.ts";

/** For the log. `error` may hold anything, so only its code and its places may be shown. */
export type HttpReport =
  | WorkspaceMismatch
  | Answered
  | EdgeFault
  | BrokenOff
  /** A program in front of the app that `core.proxies` does not have. Once for each server. */
  | { readonly event: "server.unknown_proxy" }
  /**
   * A program handed in a request without the address of its sender, and something is counted for each sender. Once for each
   * server. Each such request fails.
   */
  | { readonly event: "server.sender_unknown" }
  /** Nobody caught it. Without `request`, it is the server's own, such as a connection that the system could not accept. */
  | { readonly event: "system.unexpected"; readonly request?: string; readonly error: unknown };

/** In milliseconds. */
const defaults = {
  /** For a body, from the moment that the edge asks for it. */
  body: 10_000,
  /** Until a connection is closed whose body was not read to the end. */
  closing: 2_000,
  /** Until a connection is cut on which a request with a body waits for the answer before it. */
  waiting: 10_000,
  /** Until a request without an answer is broken off. */
  answer: 30_000,
  /** Until an answer is cut of which the other side takes nothing. Shorter, it would hit an ordinary phone with a bad line. */
  taking: 120_000,
  ...stopLimits,
};

/** The settings under `core` that a server needs. */
export interface ServerSettings {
  readonly host: string;
  readonly port: number;
  readonly workspaces: "one" | "many";
  readonly allowOrigins: readonly string[];
  readonly publicUrl?: string;
  readonly workspaceHost?: string;
  readonly workspaceHeader: boolean;
  /** The programs in front of the app, as `core.proxies` has them. Without it, none. */
  readonly proxies?: readonly string[];
  /** In bytes. */
  readonly bodyLimit: number;
  /** Whether anybody may sign up. Without it, nobody. */
  readonly signUp?: boolean;
}
export interface ServerOptions<Asker>
  extends Pick<WorkspaceWays<Asker>, "find" | "memberOf" | "noneMeant">,
    Pick<CallOptions<Asker>, "contextOf" | "signInCookies" | "addTo"> {
  readonly core: ServerSettings;
  readonly inDevelopment: boolean;
  /** Those of the app before this one, so that a browser stays inside. Without it, new ones. */
  readonly link?: LinkSecrets | undefined;
  /** Called at a stop, once the port is free for somebody else. What still runs can go on for longer. */
  readonly onClosed?: (() => void) | undefined;
  readonly edges: readonly Edge[];
  /** The routes that the code of the app brings. */
  readonly findRoute?: FindRoute<Asker>;
  /** Whether the app has replaced or closed this address of an edge. Then no edge hears of the request. */
  readonly isTaken?: (method: string, path: readonly string[]) => boolean;
  readonly whoAsks: WhoAsks<Asker>;
  /** Counts in development alone (RFC 45 rule 1). Without it, nobody can sign in with a password. */
  readonly signingIn?: {
    readonly accounts: Accounts;
    readonly sendMail: (mail: AccountMail) => Promise<void>;
    /** What a member may see of themselves. Nothing if this user is no active member of an active workspace. */
    readonly seenMember: (user: string, workspaceId: string) => Promise<SeenMember | undefined>;
  };
  readonly report: (entry: HttpReport) => void;
  /** Why the request that runs now got no connection to the database. */
  readonly whyRefused?: WhyRefused;
  /**
   * Whether there is a place for one more request in progress. It is asked after the first checks, and before the body is
   * read or any code runs.
   */
  readonly mayBegin?: () => boolean;
  /** The same for an answer that is a stream, right before its first byte. */
  readonly mayStream?: () => boolean;
  /** Runs everything for one request, from its checks to its answer. `signal` is aborted when nobody waits any more. */
  readonly around?: (request: AroundRequest, run: () => Promise<void>) => Promise<void>;
  /**
   * For the developer: a connection brought something that is no HTTP, and got this status. `number` is its own, like that of
   * a request. No other function hears of it.
   */
  readonly onUnreadable?: ((entry: { readonly number: string; readonly status: number }) => void) | undefined;
  /** For tests. */
  readonly limits?: Partial<typeof defaults>;
}
export interface AroundRequest {
  readonly number: string;
  /** What another program calls the work for which it asks. Anybody can make one up. */
  readonly traceLink: TraceLink | undefined;
  /** Made when somebody reads it. */
  readonly signal: AbortSignal;
  /** Called when nobody waits any more, and never if that was so before. */
  onLeft(listener: () => void): void;
  /** The code of the failure that whoever asked has got. Nothing for a success, and if nobody waited for the answer. */
  readonly failure: string | undefined;
  /** For the developer: what it asked for, and how it went. Nothing for the question whether the app is ready. */
  ended(): EndedRequest | undefined;
  /** Fulfilled when nothing more is sent, whether all of the answer was or not. */
  readonly closed: Promise<void>;
  /** Fulfilled when its code has ended, or when the time that it has for an answer is over. */
  readonly over: Promise<void>;
  /** Called right before the first byte of the answer. Never if nobody gets one. */
  onAnswer(listener: () => void): void;
  /** Called when the app asks for the body. What it gives is called when all of it is there, or no more of it comes. */
  onBody(listener: () => () => void): void;
  /** Hears how many bytes an answer has that is sent as a whole, right before that. Not if nobody waits for it any more. */
  onWhole(listener: (bytes: number) => void): void;
}

const aroundOf = (running: RunningRequest, ended: AroundRequest["ended"]): AroundRequest => {
  const { number, exchange, over } = running;
  return {
    ...{ number, over },
    get traceLink() {
      return traceLinkIn(exchange.rawHeaders);
    },
    get failure() {
      const hasLeft = exchange.hasLeft && !running.isBrokenOff; // One that is broken off still gets an answer.
      return hasLeft ? undefined : running.failure;
    },
    get signal() {
      return exchange.signal;
    },
    onLeft: (listener) => exchange.onLeft(listener),
    ended,
    closed: exchange.closed,
    onAnswer: (listener) => exchange.hearing.onAnswer(listener),
    onBody: (listener) => exchange.hearing.onBody(listener),
    onWhole: (listener) => exchange.hearing.onWhole((bytes) => (exchange.hasLeft ? undefined : listener(bytes))),
  };
};

export interface HttpServer {
  /** The same answer as over a connection. It never rejects. A signal of the request that is aborted ends the work behind it. */
  fetch(request: Request, from: RequestFrom): Promise<Response>;
  /**
   * The same answer, for a server that is not ours. With `next`, that gets each request for an address that the app does not
   * have.
   */
  readonly listener: AppListener;
  /** Gives the problem if it cannot. Call it once, and not after `stop`. */
  listen(): Promise<ListenProblem | undefined>;
  /** In development: the text with the link. For the window of the developer, and for no log. */
  readonly window?: string;
  /** How many requests have no whole answer yet. */
  readonly requests: number;
  /** From now on, requests are answered. */
  running(): void;
  /**
   * Finishes what runs, and says from now on that the app is not ready. `failed`: after an error that nobody caught, with
   * less time. `now`: what still runs is broken off. Each further call can only make it faster.
   */
  stop(how?: How): Promise<void>;
}
export type OpenedServer =
  { readonly ok: true; readonly server: HttpServer } | { readonly ok: false; readonly problem: ListenProblem };

/** What stands before the edges: the link, signing in, and the first checks, which know both. */
function entranceOf<Asker>(
  options: ServerOptions<Asker>,
  body: CallOptions<Asker>["body"],
  senderOf: ReturnType<typeof makeCountedSender>,
) {
  const { core, inDevelopment, report } = options;
  const link = inDevelopment ? makeLink(core.port, core.allowOrigins, options.link) : undefined;
  const signingIn =
    inDevelopment && options.signingIn
      ? makeSigningIn({
          ...{ ...options.signingIn, mode: "development", port: core.port },
          ...{ signUp: core.signUp ?? false, body, report, whyRefused: options.whyRefused },
          senderOf,
          meantMember: makeMeantWorkspace({ ...options, ...core, memberOf: options.signingIn.seenMember }),
          namesIn: (request) => namesIn(request, core),
        })
      : undefined;
  const signInCookies = [...options.signInCookies, ...(signingIn ? [signingIn.cookie] : [])];
  const check = makeFirstChecks({
    ...options,
    signInCookies,
    ...(signingIn && { signIn: signingIn.addresses, whoAsks: signingIn.whoAsks(options.whoAsks) }),
    workspaces: core.workspaces,
    sites: sitesOf({
      ...core,
      signInCookies,
      ...(inDevelopment ? { inDevelopment: ownNames.map((name) => `http://${withPort(name, core.port)}`) } : {}),
    }),
    meantWorkspace: makeMeantWorkspace({ ...options, ...core }),
    namedWorkspace: makeNamedWorkspace({ ...options, ...core }),
    namesIn: (request) => namesIn(request, core),
    linksFor(request) {
      const [path, host, header] = namesIn(request, core);
      return linksFor({ path, host, header }, core);
    },
    ...(link && {
      tryOut: {
        ...{ link, visitorOf: makeIsStranger({ ...core, link }) },
        startPage: startPage(signingIn !== undefined && core.signUp === true, core.workspaces),
      },
    }),
  });
  return { link, signingIn, signInCookies, check };
}

/** A server that listens already. */
export async function openServer<Asker>(options: ServerOptions<Asker>): Promise<OpenedServer> {
  const server = makeServer(options);
  const problem = await server.listen();
  return problem === undefined ? { ok: true, server } : { ok: false, problem };
}

/** Nobody can reach it before `listen`. */
export function makeServer<Asker>(options: ServerOptions<Asker>): HttpServer {
  const { core, inDevelopment, report } = options;
  const limits = { ...defaults, ...options.limits };
  const body = { bytes: core.bodyLimit, milliseconds: limits.body };
  const senderOf = makeCountedSender({ proxies: proxiesOf(core.proxies ?? []), inDevelopment, report });
  const { link, signingIn, signInCookies, check } = entranceOf(options, body, senderOf);
  let isRunning = false;
  let isStopping = false;
  let isClosed = false;
  const callEdge = makeCallEdge<Asker>({ ...options, signInCookies, body });
  const requests = new RunningRequests(limits, report);
  const sockets = new Set<Socket>();
  const seeProxy = watchProxies({ proxies: proxiesOf(core.proxies ?? []), report });

  async function respond(running: RunningRequest): Promise<void> {
    const { number, exchange } = running;
    const moment = {
      number,
      isRunning: isRunning && !isClosed,
      isReady: isRunning && !isStopping,
      heardOf: (user: string) => {
        running.user = user;
      },
      foundRoute: (name: string | undefined) => {
        running.route = name;
      },
    };
    const checked: Checked<Asker, Edge> = await check(exchange, moment).catch((error: unknown) => {
      if (!isGone(error, exchange.signal)) {
        report({ event: "system.unexpected", request: number, error });
      }
      const failure = "system.unexpected";
      return { answer: problemOf({ code: failure }, { request: number }), failure };
    });
    if (running.isBrokenOff) {
      return;
    }
    running.asker = checked.passed === undefined ? checked.routed?.member?.asker : checked.passed.asker;
    running.headers = (checked.passed ?? checked.routed ?? checked.signingIn)?.headers ?? {};
    if (checked.passed !== undefined && exchange.hasLeft) {
      // Whoever asked has left since. The code of the edge would run for nobody, and count nowhere. A route sees to that
      // itself. Nobody reads this answer, but a program that ended its own request still waits until there is one.
      const { headers, ...answer } = problemOf({ code: running.codeIfOver }, { request: number });
      await exchange.send({ ...answer, headers: { ...headers, ...running.headers } });
      return;
    }
    await passOn(checked, running);
  }

  async function passOn(checked: Checked<Asker, Edge>, running: RunningRequest): Promise<void> {
    const { number, exchange } = running;
    if (!("answer" in checked) && options.mayBegin?.() === false) {
      running.failure = "system.busy";
      const full = problemOf(withReason({ code: "system.busy" }, options.whyRefused), { request: number });
      await exchange.send({ ...full, headers: { ...full.headers, ...running.headers } });
      return;
    }
    if (checked.passed !== undefined) {
      await callEdge(checked.passed, running);
    } else if (checked.routed !== undefined) {
      await callRoute(checked.routed, running, {
        limits: body,
        signInCookies,
        senderOf,
        whyRefused: options.whyRefused,
        mayStream: options.mayStream,
      });
    } else if (checked.signingIn !== undefined) {
      await signingIn?.answer(checked.signingIn, running);
    } else {
      running.failure = checked.failure;
      running.isStranger = checked.isStranger === true;
      await exchange.send(checked.answer);
    }
  }
  const addresses = {
    edges: options.edges,
    workspaces: core.workspaces,
    hasLink: link !== undefined,
    signIn: signingIn?.addresses,
    findRoute: options.findRoute,
    isTaken: options.isTaken,
  };
  const endedOf = makeAskedFor(addresses);
  function begin(exchange: Exchange): void {
    seeProxy(exchange);
    const { around = (_, run) => run() } = options;
    requests.begin(exchange, (running) =>
      around(
        aroundOf(running, () => endedOf(running)),
        () => respond(running),
      ),
    );
  }
  const takeTurn = makeTurns({ waiting: limits.waiting, isStopping: () => isStopping });
  const servers: Server[] = [];
  const closesAtOnce = () => inDevelopment || !isRunning || servers.length === 0;
  const onClosed = () => {
    isClosed = true;
    options.onClosed?.();
  };
  const stop = makeStop({ servers, sockets, requests, limits, closesAtOnce, onClosed });
  return {
    ...(link && { window: link.window() }),
    get requests() {
      return requests.count;
    },
    fetch: makeFetch({ begin, report, taking: limits.taking }),
    listener: makeListener({
      ...{ begin, takeTurn, limits },
      hasAddress: makeHasAddress(addresses),
    }),
    async listen() {
      const listening = await listen({
        host: core.host,
        port: core.port,
        inDevelopment,
        answer(incoming, response) {
          takeTurn(incoming, response, () => begin(new ConnectionExchange(incoming, response, limits)));
        },
        onConnection: (socket) => sockets.add(socket.once("close", () => sockets.delete(socket))),
        onError: (error) => report({ event: "system.unexpected", error }),
        onUnreadable:
          options.onUnreadable && ((status) => options.onUnreadable?.({ number: newRequestNumber(), status })),
      });
      if (!listening.ok) {
        return listening.problem;
      }
      servers.push(...listening.servers);
      return undefined;
    },
    running() {
      isRunning = true;
    },
    stop(how) {
      isStopping = true;
      return stop(how);
    },
  };
}
