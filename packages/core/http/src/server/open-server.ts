// The server of an app: listens, checks each request, and hands on what passed (RFC 36 rules 1 to 6, 12 and 36).
import type { IncomingMessage, Server } from "node:http";
import type { Socket } from "node:net";
import { type AccountMail, type Accounts, makeSigningIn } from "../accounts/accounts.ts";
import { problemOf, transmit } from "../answer/answer.ts";
import {
  type Checked,
  type FindRoute,
  makeFirstChecks,
  makeMeantWorkspace,
  sitesOf,
  type WhoAsks,
  type WorkspaceMismatch,
  type WorkspaceWays,
} from "../checks/checks.ts";
import { isProxy, proxiesOf, senderOf } from "../request/request.ts";
import { makeIsStranger, makeLink, ownNames, startPage, withPort } from "../try-out/try-out.ts";
import { type Answered, type CallOptions, type Edge, type EdgeFault, makeCallEdge } from "./call-edge.ts";
import { callRoute, type RouteFault } from "./call-route.ts";
import { type ListenProblem, listen } from "./listen.ts";
import { type BrokenOff, type RunningRequest, RunningRequests } from "./running-requests.ts";
import { type How, makeStop, stopLimits } from "./stop.ts";

/** For the log. `error` may hold anything, so only its code and its places may be shown. */
export type HttpReport =
  | WorkspaceMismatch
  | Answered
  | EdgeFault
  | RouteFault
  | BrokenOff
  /** A program in front of the app that `core.proxies` does not have. Once for each server. */
  | { readonly event: "server.unknown_proxy" }
  /** Nobody caught it. Without `request`, it is the server's own, such as a connection that the system could not accept. */
  | { readonly event: "system.unexpected"; readonly request?: string; readonly error: unknown };

/** In milliseconds. */
const defaults = {
  /** For a body, from the moment that the edge asks for it. */
  body: 10_000,
  /** Until a connection is closed whose body was not read to the end. */
  closing: 2_000,
  /** Until a request without an answer is broken off. */
  answer: 30_000,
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
  extends Pick<WorkspaceWays<Asker>, "find" | "memberOf">,
    Pick<CallOptions<Asker>, "contextOf" | "signInCookies"> {
  readonly core: ServerSettings;
  readonly inDevelopment: boolean;
  readonly edges: readonly Edge[];
  /** The routes that the code of the app brings. */
  readonly findRoute?: FindRoute<Asker>;
  readonly whoAsks: WhoAsks<Asker>;
  /** Counts in development alone (RFC 45 rule 1). Without it, nobody can sign in with a password. */
  readonly signingIn?: { readonly accounts: Accounts; readonly sendMail: (mail: AccountMail) => Promise<void> };
  readonly report: (entry: HttpReport) => void;
  /** For tests. */
  readonly limits?: Partial<typeof defaults>;
}
export interface HttpServer {
  /** Gives the problem if it cannot. Call it once, and not after `stop`. */
  listen(): Promise<ListenProblem | undefined>;
  /** In development: the text with the link. For the window of the developer, and for no log. */
  readonly window?: string;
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
function entranceOf<Asker>(options: ServerOptions<Asker>, body: CallOptions<Asker>["body"]) {
  const { core, inDevelopment, report } = options;
  const link = inDevelopment ? makeLink(core.port, core.allowOrigins) : undefined;
  const proxies = proxiesOf(core.proxies ?? []);
  const signingIn =
    inDevelopment && options.signingIn
      ? makeSigningIn({
          ...{ ...options.signingIn, mode: "development", port: core.port },
          ...{ signUp: core.signUp ?? false, body, report },
          // Without an address, the connection is gone. All of those count as one sender.
          senderOf: ({ headers, socket }) =>
            senderOf(socket.remoteAddress ?? "", headers["x-forwarded-for"]?.toString(), proxies),
        })
      : undefined;
  const signInCookies = [...options.signInCookies, ...(signingIn ? [signingIn.cookie] : [])];
  const check = makeFirstChecks({
    ...options,
    signInCookies,
    ...(signingIn && { signInAddresses: signingIn.addresses, whoAsks: signingIn.whoAsks(options.whoAsks) }),
    workspaces: core.workspaces,
    sites: sitesOf({
      ...core,
      signInCookies,
      ...(inDevelopment ? { inDevelopment: ownNames.map((name) => `http://${withPort(name, core.port)}`) } : {}),
    }),
    meantWorkspace: makeMeantWorkspace({ ...options, ...core }),
    ...(link && {
      tryOut: {
        ...{ link, visitorOf: makeIsStranger({ ...core, link }) },
        startPage: startPage(signingIn !== undefined && core.signUp === true),
      },
    }),
  });
  return { link, signingIn, signInCookies, check };
}

/**
 * Says once that a proxy is there which nobody named (RFC 47 rule 9). Until somebody does, everybody behind it has one
 * address, and a stranger with many wrong passwords would lock out all.
 */
function watchProxies({ core, report }: Pick<ServerOptions<unknown>, "core" | "report">) {
  const proxies = proxiesOf(core.proxies ?? []);
  let isSaid = false;
  return ({ headers, socket }: IncomingMessage): void => {
    const { remoteAddress } = socket;
    if (isSaid || headers["x-forwarded-for"] === undefined || remoteAddress === undefined) {
      return;
    }
    if (!isProxy(remoteAddress, proxies)) {
      isSaid = true;
      report({ event: "server.unknown_proxy" });
    }
  };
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
  const { link, signingIn, signInCookies, check } = entranceOf(options, body);
  let isRunning = false;
  let isStopping = false;
  const callEdge = makeCallEdge<Asker>({ ...options, signInCookies, body });
  const requests = new RunningRequests(limits, report);
  const sockets = new Set<Socket>();
  const seeProxy = watchProxies(options);

  async function respond(running: RunningRequest): Promise<void> {
    const { number, exchange } = running;
    const { method = "", url = "", rawHeaders } = exchange.incoming;
    const moment = { number, isRunning, isReady: isRunning && !isStopping };
    const checked: Checked<Asker, Edge> = await check({ method, url, rawHeaders }, moment).catch((error: unknown) => {
      report({ event: "system.unexpected", request: number, error });
      return { answer: problemOf({ code: "system.unexpected" }, { request: number }) };
    });
    if (running.isBrokenOff) {
      return;
    }
    running.headers = (checked.passed ?? checked.routed ?? checked.signingIn)?.headers ?? {};
    if (checked.passed !== undefined) {
      await callEdge(checked.passed, running);
    } else if (checked.routed !== undefined) {
      await callRoute(checked.routed, running, report);
    } else if (checked.signingIn !== undefined) {
      await signingIn?.answer(checked.signingIn, exchange, number);
    } else {
      await transmit(exchange, checked.answer);
    }
  }
  const servers: Server[] = [];
  const closesAtOnce = () => inDevelopment || !isRunning || servers.length === 0;
  const stop = makeStop({ servers, sockets, requests, limits, closesAtOnce });
  return {
    ...(link && { window: link.window() }),
    async listen() {
      const listening = await listen({
        host: core.host,
        port: core.port,
        inDevelopment,
        answer(incoming, response) {
          seeProxy(incoming);
          requests.begin(incoming, response, respond);
        },
        onConnection: (socket) => sockets.add(socket.once("close", () => sockets.delete(socket))),
        onError: (error) => report({ event: "system.unexpected", error }),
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
