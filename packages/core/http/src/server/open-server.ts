// The server of an app: listens, checks each request, and hands on what passed (RFC 36 rules 1 to 6, 12 and 36).
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { problemOf, transmit } from "../answer/answer.ts";
import {
  makeFirstChecks,
  makeMeantWorkspace,
  sitesOf,
  type WhoAsks,
  type WorkspaceMismatch,
  type WorkspaceWays,
} from "../checks/checks.ts";
import { makeIsStranger, makeLink, ownNames, withPort } from "../try-out/try-out.ts";
import { type Answered, type CallOptions, type Edge, type EdgeFault, makeCallEdge } from "./call-edge.ts";
import { end, type ListenProblem, listen } from "./listen.ts";

/** For the log. `error` may hold anything, so only its code and its places may be shown. */
export type HttpReport =
  | WorkspaceMismatch
  | Answered
  | EdgeFault
  /** Nobody caught it. Without `request`, it is the server's own, such as a connection that the system could not accept. */
  | { readonly event: "system.unexpected"; readonly request?: string; readonly error: unknown };

/** In milliseconds. */
const defaults = {
  /** For a body, from the moment that the edge asks for it. */
  body: 10_000,
  /** Until a connection is closed whose body was not read to the end. */
  closing: 2_000,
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
  /** In bytes. */
  readonly bodyLimit: number;
}
export interface ServerOptions<Asker>
  extends Pick<WorkspaceWays<Asker>, "find" | "memberOf">,
    Pick<CallOptions<Asker>, "contextOf" | "signInCookies"> {
  readonly core: ServerSettings;
  readonly inDevelopment: boolean;
  readonly edges: readonly Edge[];
  readonly whoAsks: WhoAsks<Asker>;
  readonly report: (entry: HttpReport) => void;
  /** For tests. */
  readonly limits?: Partial<typeof defaults>;
}
export interface HttpServer {
  /** In development: the text with the link. For the window of the developer, and for no log. */
  readonly window?: string;
  /** From now on, requests are answered. */
  running(): void;
  /** Takes nothing new, and closes every connection, also one with a request that still runs. */
  stop(): Promise<void>;
}
export type OpenedServer =
  { readonly ok: true; readonly server: HttpServer } | { readonly ok: false; readonly problem: ListenProblem };

export async function openServer<Asker>(options: ServerOptions<Asker>): Promise<OpenedServer> {
  const { core, inDevelopment, report } = options;
  const limits = { ...defaults, ...options.limits };
  const link = inDevelopment ? makeLink(core.port, core.allowOrigins) : undefined;
  const check = makeFirstChecks({
    ...options,
    workspaces: core.workspaces,
    sites: sitesOf({
      ...core,
      signInCookies: options.signInCookies,
      ...(inDevelopment ? { inDevelopment: ownNames.map((name) => `http://${withPort(name, core.port)}`) } : {}),
    }),
    meantWorkspace: makeMeantWorkspace({ ...options, ...core }),
    ...(link && { tryOut: { link, visitorOf: makeIsStranger({ ...core, link }) } }),
  });
  let isReady = false;

  const callEdge = makeCallEdge<Asker>({ ...options, body: { bytes: core.bodyLimit, milliseconds: limits.body } });

  async function respond(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const number = randomBytes(16).toString("hex");
    const gone = new AbortController();
    response.once("close", () => {
      if (!response.writableFinished) {
        gone.abort();
      }
    });
    const exchange = { incoming, response, signal: gone.signal, closing: limits.closing };
    const { method = "", url = "", rawHeaders } = incoming;
    const checked = await check({ method, url, rawHeaders }, { number, isReady }).catch((error: unknown) => {
      report({ event: "system.unexpected", request: number, error });
      return { passed: undefined, answer: problemOf({ code: "system.unexpected" }, { request: number }) };
    });
    await (checked.passed === undefined
      ? transmit(exchange, checked.answer)
      : callEdge(checked.passed, exchange, number));
  }
  const listening = await listen({
    ...{ host: core.host, port: core.port, inDevelopment },
    answer: (incoming, response) => {
      respond(incoming, response).catch(() => response.destroy()); // A report that throws.
    },
    onError: (error) => report({ event: "system.unexpected", error }),
  });
  if (!listening.ok) {
    return listening;
  }
  return {
    ok: true,
    server: {
      ...(link && { window: link.window() }),
      running() {
        isReady = true;
      },
      async stop() {
        await Promise.all(listening.servers.map(end));
      },
    },
  };
}
